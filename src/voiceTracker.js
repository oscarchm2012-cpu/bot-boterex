const {
  addVoiceTime,
  addStreamTime,
  addMoney,
  getUserStats,
  getActiveFruitBuff,
  getHighestPetStage,
  getChannelConfig,
} = require('./database');
const { computeXp, computeLevel, computeEvolutionStage, computeMoneyMultiplier } = require('./utils');

// userId -> { channelId, channelName, joinedAt, muted }
const activeVoiceSessions = new Map();
// userId -> startedAt (ms)
const activeStreamSessions = new Map();
// userId -> startedAt (ms); aktywna tylko gdy użytkownik jest na VC, nie jest wyciszony i kanał na to pozwala
const activeEarningSessions = new Map();
// userId -> ułamkowa reszta dolarów jeszcze nieprzyznana - żeby wiele osobnych rozliczeń nie
// zawyżało sumy przez niezależne zaokrąglanie każdego z osobna (np. 10× "1s przy mnożniku 0.5"
// dawałoby 10× round(0.5)=10$ zamiast poprawnych ~5$).
const earningCarry = new Map();
// userId -> { bonus, expiresAtMs } dla ostatnio zjedzonego owocu - trzymane w pamięci NIEZALEŻNIE
// od kolumn active_fruit_* w bazie, bo te po wygaśnięciu przestają być widoczne (getActiveFruitBuff
// filtruje po expires_at > now), a rozliczeniu wciąż może być potrzebna wiedza "jaki bonus i do
// kiedy obowiązywał", żeby poprawnie rozdzielić okres na część przed i po wygaśnięciu - patrz
// rawEarningAmount. Czyszczone, gdy okno rozliczeniowe sięgnie już za granicę wygaśnięcia.
const fruitBuffInfo = new Map();
// userId -> Timeout, żeby rozliczenie po wygaśnięciu buffa nie czekało do 10 sekund (kosmetyczne -
// poprawność nie zależy od tego timera, patrz rawEarningAmount/settleEarningWindow).
const fruitExpiryTimers = new Map();

function elapsedSeconds(startedAtMs) {
  return Math.floor((Date.now() - startedAtMs) / 1000);
}

// Mnożnik zarobków = (mnożnik z etapu ewolucji kaczki [wyższy z: etapu z poziomu i etapu
// ręcznie przyznanego] + bonus z owocu) × mnożnik kanału głosowego, na którym użytkownik obecnie
// zarabia. Zwraca 0, jeśli kanał w ogóle nie pozwala zarabiać.
//
// `fruitBonusOverride`, jeśli podany, zastępuje żywy odczyt buffa z bazy - używane przez
// rawEarningAmount, gdy rozliczany fragment okna ma zapamiętany (ewentualnie już wygasły w bazie,
// ale wciąż obowiązujący dla TEGO fragmentu) bonus z fruitBuffInfo.
function currentMoneyMultiplier(userId, fruitBonusOverride) {
  const session = activeVoiceSessions.get(userId);
  const channelConfig = session ? getChannelConfig(session.channelId) : null;
  if (!channelConfig || channelConfig.earning_enabled === 0) return 0;

  const stats = getUserStats(userId);
  const xp = computeXp(stats?.voice_seconds ?? 0);
  const { level } = computeLevel(xp);
  const levelStage = computeEvolutionStage(level);
  const grantedStage = getHighestPetStage(userId);
  const stage = Math.max(levelStage, grantedStage);
  const duckMultiplier = computeMoneyMultiplier(stage);

  const fruitBonus = fruitBonusOverride !== undefined ? fruitBonusOverride : (getActiveFruitBuff(userId)?.bonus ?? 0);

  return (duckMultiplier + fruitBonus) * channelConfig.multiplier;
}

// Zapamiętuje bonus i dokładny moment wygaśnięcia aktywowanego właśnie owocu, niezależnie od
// bazy - patrz komentarz przy fruitBuffInfo. Wywołujący musi WCZEŚNIEJ rozliczyć dotychczasowy
// czas (checkpointEarning) starym stanem, zanim nadpisze go nowym.
function recordFruitBuff(userId, bonus, expiresAtMs) {
  fruitBuffInfo.set(userId, { bonus, expiresAtMs });
}

// Surowa (bez uwzględnienia carry) kwota zarobku za okno [fromMs, toMs), poprawnie podzielona na
// granicy zapamiętanego wygaśnięcia buffa owocowego, jeśli ta granica mieści się w tym oknie.
// To jest JEDYNE miejsce liczące pieniądze za upływ czasu - i settleEarningWindow (rzeczywiste
// rozliczenie), i getLiveMoney (podgląd na żywo) korzystają z tej samej funkcji, więc wynik nie
// zależy od tego, KIEDY i PRZEZ CO (timer wygaśnięcia, okresowy flush co 10s, koniec sesji przy
// wyjściu/wyciszeniu/zjedzeniu kolejnego owocu) dany fragment czasu zostanie rozliczony.
function rawEarningAmount(userId, fromMs, toMs) {
  if (toMs <= fromMs) return 0;

  const info = fruitBuffInfo.get(userId);

  if (info && info.expiresAtMs > fromMs && info.expiresAtMs < toMs) {
    // Buff wygasa W TRAKCIE tego okna - rozdziel dokładnie na granicy wygaśnięcia. Liczymy w
    // pełnej precyzji milisekundowej (żadnego pośredniego zaokrąglania do sekund w każdym
    // segmencie osobno), żeby podział nie tracił ułamków sekund na granicy.
    const before = ((info.expiresAtMs - fromMs) / 1000) * currentMoneyMultiplier(userId, info.bonus);
    const after = ((toMs - info.expiresAtMs) / 1000) * currentMoneyMultiplier(userId, undefined);
    return before + after;
  }

  // Buff zapamiętany i obowiązujący przez całe to okno -> użyj go. W przeciwnym razie (brak
  // zapamiętanego buffa albo już w pełni wygasł przed tym oknem) -> żywy odczyt z bazy.
  const bonusOverride = info && info.expiresAtMs >= toMs ? info.bonus : undefined;
  return ((toMs - fromMs) / 1000) * currentMoneyMultiplier(userId, bonusOverride);
}

// Rzeczywiście kredytuje zarobek za okno [fromMs, toMs) (patrz rawEarningAmount) i sprząta
// zapamiętany buff, jeśli okno sięgnęło już za granicę jego wygaśnięcia - od tego momentu jest
// nieaktualny i kolejne okna mają wrócić do żywego odczytu z bazy.
function settleEarningWindow(userId, username, fromMs, toMs) {
  if (toMs <= fromMs) return;

  const info = fruitBuffInfo.get(userId);
  const raw = rawEarningAmount(userId, fromMs, toMs) + (earningCarry.get(userId) ?? 0);
  const whole = Math.floor(raw);
  earningCarry.set(userId, raw - whole);
  if (whole > 0) {
    addMoney(userId, username, whole);
  }

  if (info && info.expiresAtMs <= toMs) {
    fruitBuffInfo.delete(userId);
  }
}

function startVoiceSession(userId, channelId, channelName, muted = false) {
  activeVoiceSessions.set(userId, { channelId, channelName, joinedAt: Date.now(), muted });
}

// Aktualizuje zapamiętany stan wyciszenia bez ruszania reszty sesji - używane przy każdej
// zmianie mute (oprócz natychmiastowego start/stop zarabiania), żeby flushOngoing wiedziało
// przy okresowej rekoncyliacji, czy dana osoba POWINNA teraz zarabiać.
function setVoiceSessionMuted(userId, muted) {
  const session = activeVoiceSessions.get(userId);
  if (session) session.muted = muted;
}

function endVoiceSession(userId, username) {
  const session = activeVoiceSessions.get(userId);
  if (!session) return;
  activeVoiceSessions.delete(userId);
  addVoiceTime(userId, username, session.channelId, session.channelName, elapsedSeconds(session.joinedAt));
}

function startStreamSession(userId) {
  if (activeStreamSessions.has(userId)) return;
  activeStreamSessions.set(userId, Date.now());
}

function endStreamSession(userId, username) {
  const startedAt = activeStreamSessions.get(userId);
  if (!startedAt) return;
  activeStreamSessions.delete(userId);
  addStreamTime(userId, username, elapsedSeconds(startedAt));
}

function startEarningSession(userId) {
  if (activeEarningSessions.has(userId)) return;
  activeEarningSessions.set(userId, Date.now());

  // Jeśli w pamięci brakuje informacji o buffie (np. bot wystartował, gdy ta osoba nie była
  // jeszcze na VC - index.js odtwarza fruitBuffInfo tylko dla tych już podłączonych w momencie
  // restartu - a dołączyła/odblokowała zarabianie dopiero teraz), a w bazie wciąż jest aktywny
  // buff, dociągnij go, żeby rozliczenie tej sesji o nim wiedziało. Nie nadpisujemy istniejącego
  // wpisu - mógłby to być jeszcze nierozliczony, już wygasły buff czekający na sprzątnięcie przez
  // settleEarningWindow; nadpisanie zgubiłoby tamto rozliczenie.
  if (!fruitBuffInfo.has(userId)) {
    const activeFruit = getActiveFruitBuff(userId);
    if (activeFruit) {
      fruitBuffInfo.set(userId, { bonus: activeFruit.bonus, expiresAtMs: activeFruit.expiresAt });
    }
  }
}

function endEarningSession(userId, username) {
  const startedAt = activeEarningSessions.get(userId);
  if (!startedAt) return;
  activeEarningSessions.delete(userId);
  settleEarningWindow(userId, username, startedAt, Date.now());
}

// Rozlicza dotychczasowy, jeszcze nieopłacony czas zarobkowy TUŻ PRZED zmianą czegoś, co wpływa
// na mnożnik (zjedzenie owocu, wygaśnięcie jego buffa), i od razu zaczyna nową sesję. Dzięki
// settleEarningWindow/rawEarningAmount wynik jest poprawny niezależnie od tego, czy w
// rozliczanym oknie mieści się granica wygaśnięcia buffa, czy nie.
function checkpointEarning(userId, username) {
  if (!activeEarningSessions.has(userId)) return;
  endEarningSession(userId, username);
  startEarningSession(userId);
}

// Planuje automatyczne rozliczenie wkrótce po wygaśnięciu buffa owocowego, żeby zarobek nie
// czekał na wypłatę aż do najbliższego okresowego flusha (do 10s). To tylko optymalizacja
// responsywności - poprawność kwoty NIE zależy od tego timera (patrz rawEarningAmount), więc
// obojętne jest, czy ten checkpoint wykona się timer, okresowy flush, czy koniec sesji przy
// wyjściu/wyciszeniu - wynik będzie identyczny. Nowe wywołanie dla tego samego użytkownika
// anuluje poprzedni zaplanowany checkpoint (zjedzenie kolejnego owocu nadpisuje poprzedni buff).
function scheduleFruitExpiryCheckpoint(userId, username, expiresAtMs) {
  const existing = fruitExpiryTimers.get(userId);
  if (existing) clearTimeout(existing);

  const delay = Math.max(0, expiresAtMs - Date.now()) + 250;
  const timer = setTimeout(() => {
    fruitExpiryTimers.delete(userId);
    checkpointEarning(userId, username);
  }, delay);
  timer.unref?.();
  fruitExpiryTimers.set(userId, timer);
}

// Zapisuje wszystkie aktywne sesje do bazy, np. przy zamykaniu bota.
// Kolejność ma znaczenie: earning musi rozliczyć się PRZED zamknięciem sesji głosowej,
// bo mnożnik kanału jest odczytywany z wciąż aktywnej sesji głosowej danej osoby.
function flushAll(getUsername) {
  for (const userId of [...activeEarningSessions.keys()]) {
    endEarningSession(userId, getUsername(userId));
  }
  for (const userId of [...activeVoiceSessions.keys()]) {
    endVoiceSession(userId, getUsername(userId));
  }
  for (const userId of [...activeStreamSessions.keys()]) {
    endStreamSession(userId, getUsername(userId));
  }
}

// Dopisuje do bazy czas trwających sesji bez ich kończenia (np. co 10s), żeby dane nie czekały
// aż ktoś wyjdzie z kanału / przestanie streamować.
function flushOngoing(getUsername) {
  const now = Date.now();

  // Rekoncyliacja: kto POWINIEN teraz zarabiać (podłączony, nie wyciszony, kanał pozwala) vs
  // kto faktycznie ma aktywną sesję zarobkową. Naprawia m.in. sytuację, gdy admin z powrotem
  // włączy zarabianie na kanale w trakcie czyjejś obecności - zarabianie wznawia się samo przy
  // najbliższym ticku, bez potrzeby zmiany kanału/wyciszenia przez użytkownika.
  for (const [userId, session] of activeVoiceSessions) {
    const shouldEarn = !session.muted && getChannelConfig(session.channelId).earning_enabled !== 0;
    const isEarning = activeEarningSessions.has(userId);
    if (shouldEarn && !isEarning) {
      startEarningSession(userId);
    } else if (!shouldEarn && isEarning) {
      endEarningSession(userId, getUsername(userId));
    }
  }

  for (const [userId, session] of activeVoiceSessions) {
    const seconds = Math.floor((now - session.joinedAt) / 1000);
    if (seconds > 0) {
      addVoiceTime(userId, getUsername(userId), session.channelId, session.channelName, seconds);
      session.joinedAt = now;
    }
  }

  for (const [userId, startedAt] of activeStreamSessions) {
    const seconds = Math.floor((now - startedAt) / 1000);
    if (seconds > 0) {
      addStreamTime(userId, getUsername(userId), seconds);
      activeStreamSessions.set(userId, now);
    }
  }

  // WAŻNE: to samo settleEarningWindow, które woła checkpointEarning/endEarningSession - dzięki
  // temu okresowy flush poprawnie dzieli okno na granicy wygaśnięcia buffa owocowego dokładnie
  // tak samo, jak zrobiłby to zaplanowany timer, gdyby zdążył odpalić się pierwszy.
  for (const [userId, startedAt] of activeEarningSessions) {
    if (now > startedAt) {
      settleEarningWindow(userId, getUsername(userId), startedAt, now);
      activeEarningSessions.set(userId, now);
    }
  }
}

// Ile sekund trwa aktualna (jeszcze niezapisana) sesja - do wyświetlenia na żywo w /info i /profil.
function getLiveVoiceSeconds(userId) {
  const session = activeVoiceSessions.get(userId);
  return session ? elapsedSeconds(session.joinedAt) : 0;
}

function getLiveStreamSeconds(userId) {
  const startedAt = activeStreamSessions.get(userId);
  return startedAt ? elapsedSeconds(startedAt) : 0;
}

function getLiveMoney(userId) {
  const startedAt = activeEarningSessions.get(userId);
  if (!startedAt) return 0;
  const raw = rawEarningAmount(userId, startedAt, Date.now()) + (earningCarry.get(userId) ?? 0);
  return Math.floor(raw);
}

module.exports = {
  startVoiceSession,
  setVoiceSessionMuted,
  endVoiceSession,
  startStreamSession,
  endStreamSession,
  startEarningSession,
  endEarningSession,
  checkpointEarning,
  recordFruitBuff,
  scheduleFruitExpiryCheckpoint,
  flushAll,
  flushOngoing,
  getLiveVoiceSeconds,
  getLiveStreamSeconds,
  getLiveMoney,
};
