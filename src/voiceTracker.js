const {
  addVoiceTime,
  addStreamTime,
  addMoney,
  getUserStats,
  getActiveFruitBuff,
  getRawFruitBuff,
  getHighestPetStage,
  getChannelConfig,
  getChannelConfigHistorySince,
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
// userId -> { earning_enabled, multiplier, updated_at, ... } - konfiguracja kanału obowiązująca
// DOKŁADNIE na początku aktualnie nierozliczonego okna zarobkowego tej osoby (patrz
// snapshotChannelConfig). Same w sobie NIE wystarcza do rozliczenia całego okna - admin mógł
// zmienić ustawienia kanału więcej niż raz, zanim doszło do kolejnego rozliczenia, a migawka
// zna tylko stan "na starcie". Dlatego rawEarningAmount łączy ją z PEŁNĄ historią zmian z
// channel_config_history (getChannelConfigHistorySince) - migawka daje wartość początkową, a
// historia wszystkie kolejne granice w środku okna, więc żadna zmiana pośrednia nie ginie.
// Odświeżana dopiero PO rozliczeniu okna do stanu na jego koniec.
const channelSnapshot = new Map();

// Bazowa stawka zarobków to 1$ za tyle milisekund - mnożnik (etap ewolucji + bonus z owocu +
// mnożnik kanału) mnoży się przez tę jednostkę, nie przez sekundę.
const MS_PER_EARNING_UNIT = 60_000;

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
//
// `channelConfigOverride`, jeśli podany, zastępuje żywy odczyt konfiguracji kanału - używane przez
// rawEarningAmount, żeby rozliczenie całego okna korzystało z migawki sprzed ewentualnej zmiany
// przez admina (patrz komentarz przy channelSnapshot), a nie z tego, co jest w bazie TERAZ.
function currentMoneyMultiplier(userId, fruitBonusOverride, channelConfigOverride) {
  let channelConfig = channelConfigOverride;
  if (channelConfig === undefined) {
    const session = activeVoiceSessions.get(userId);
    channelConfig = session ? getChannelConfig(session.channelId) : null;
  }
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

// Konfiguracja kanału, na którym dana osoba obecnie jest, w kształcie zgodnym z getChannelConfig -
// migawka do użycia przez cały nowo rozpoczynany okres zarobkowy (patrz channelSnapshot).
function snapshotChannelConfig(userId) {
  const session = activeVoiceSessions.get(userId);
  return session ? getChannelConfig(session.channelId) : { earning_enabled: 0, multiplier: 1 };
}

// Zapamiętuje bonus i dokładny moment wygaśnięcia aktywowanego właśnie owocu, niezależnie od
// bazy - patrz komentarz przy fruitBuffInfo. Wywołujący musi WCZEŚNIEJ rozliczyć dotychczasowy
// czas (checkpointEarning) starym stanem, zanim nadpisze go nowym.
function recordFruitBuff(userId, bonus, expiresAtMs) {
  fruitBuffInfo.set(userId, { bonus, expiresAtMs });
}

// Zwraca fruitBuffInfo dla userId tylko jeśli wciąż jest potwierdzone przez bazę - broni przed
// użyciem nieaktualnego bonusu, gdy admin wyczyścił buff bezpośrednio w panelu (osobny proces,
// bot nie dostaje o tym żadnego zdarzenia). Jeśli buff zapamiętany w pamięci i tak już w pełni
// wygasł przed `fromMs`, nie ma potrzeby pytać bazy - i tak nie zostanie użyty jako override.
// W razie rozjazdu (baza pokazuje co innego niż to, co pamiętamy, albo buff w ogóle zniknął z
// bazy) zapamiętany wpis jest kasowany - celowo NIE dzielimy wtedy okna w miejscu domniemanej
// zmiany (nie znamy dokładnego momentu wyczyszczenia), tylko przestajemy stosować bonus dla
// całego rozliczanego okna, żeby nie zawyżać wypłaty.
function getValidFruitBuffInfo(userId, fromMs) {
  const info = fruitBuffInfo.get(userId);
  if (!info) return undefined;
  if (info.expiresAtMs <= fromMs) return info;

  const raw = getRawFruitBuff(userId);
  if (!raw || raw.expiresAt !== info.expiresAtMs) {
    fruitBuffInfo.delete(userId);
    return undefined;
  }
  return info;
}

// Surowa (bez uwzględnienia carry) kwota zarobku za okno [fromMs, toMs), poprawnie podzielona na
// KAŻDEJ granicy, która mieści się w tym oknie: wygaśnięciu zapamiętanego buffa owocowego (znamy
// dokładny moment - patrz fruitBuffInfo) i KAŻDEJ zmianie konfiguracji kanału przez admina w
// panelu w tym oknie (patrz channelSnapshot i getChannelConfigHistorySince - może ich być
// więcej niż jedna między dwoma rozliczeniami, dlatego używamy pełnej historii, a nie tylko
// porównania "migawka sprzed vs stan teraz", które widziałoby wyłącznie ostatnią z nich).
// Zbieramy wszystkie istotne punkty podziału, sortujemy i dla każdego powstałego odcinka
// dobieramy właściwy bonus/konfigurację kanału. Liczymy w pełnej precyzji milisekundowej (żadnego
// pośredniego zaokrąglania do sekund per odcinek), żeby podział nie tracił ułamków sekund.
//
// To jest JEDYNE miejsce liczące pieniądze za upływ czasu - i settleEarningWindow (rzeczywiste
// rozliczenie), i getLiveMoney (podgląd na żywo) korzystają z tej samej funkcji, więc wynik nie
// zależy od tego, KIEDY i PRZEZ CO (timer wygaśnięcia, okresowy flush co 10s, koniec sesji przy
// wyjściu/wyciszeniu/zjedzeniu kolejnego owocu) dany fragment czasu zostanie rozliczony.
function rawEarningAmount(userId, fromMs, toMs) {
  if (toMs <= fromMs) return 0;

  const fruitInfo = getValidFruitBuffInfo(userId, fromMs);

  const session = activeVoiceSessions.get(userId);
  const startingChannel = channelSnapshot.get(userId) ?? snapshotChannelConfig(userId);
  const channelChanges = session
    ? getChannelConfigHistorySince(session.channelId, fromMs).filter((c) => c.changedAt < toMs)
    : [];

  const boundaries = new Set([fromMs, toMs]);
  if (fruitInfo && fruitInfo.expiresAtMs > fromMs && fruitInfo.expiresAtMs < toMs) {
    boundaries.add(fruitInfo.expiresAtMs);
  }
  for (const change of channelChanges) {
    boundaries.add(change.changedAt);
  }
  const points = [...boundaries].sort((a, b) => a - b);

  let total = 0;
  let currentChannelConfig = startingChannel;
  let changeIndex = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    const segFrom = points[i];
    const segTo = points[i + 1];
    if (segTo <= segFrom) continue;

    // Zastosuj wszystkie zmiany kanału wchodzące w życie dokładnie na starcie tego odcinka
    // (zwykle jedna, ale nic nie stoi na przeszkodzie, żeby dwie trafiły w tę samą milisekundę).
    while (changeIndex < channelChanges.length && channelChanges[changeIndex].changedAt === segFrom) {
      currentChannelConfig = channelChanges[changeIndex];
      changeIndex += 1;
    }

    const bonusOverride = fruitInfo && fruitInfo.expiresAtMs > segFrom ? fruitInfo.bonus : undefined;
    total += ((segTo - segFrom) / MS_PER_EARNING_UNIT) * currentMoneyMultiplier(userId, bonusOverride, currentChannelConfig);
  }
  return total;
}

// Rzeczywiście kredytuje zarobek za okno [fromMs, toMs) (patrz rawEarningAmount), sprząta
// zapamiętany buff, jeśli okno sięgnęło już za granicę jego wygaśnięcia (od tego momentu jest
// nieaktualny), i odświeża migawkę konfiguracji kanału na kolejne okno.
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

  channelSnapshot.set(userId, snapshotChannelConfig(userId));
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

// Zapis do bazy PRZED usunięciem sesji z pamięci - jeśli addVoiceTime rzuci (np. baza chwilowo
// niedostępna), sesja zostaje i przy kolejnej próbie policzy się od tego samego joinedAt, zamiast
// bezpowrotnie zgubić ten czas (co działoby się, gdyby usunąć wpis z mapy przed udanym zapisem).
function endVoiceSession(userId, username) {
  const session = activeVoiceSessions.get(userId);
  if (!session) return;
  addVoiceTime(userId, username, session.channelId, session.channelName, elapsedSeconds(session.joinedAt));
  activeVoiceSessions.delete(userId);
}

function startStreamSession(userId) {
  if (activeStreamSessions.has(userId)) return;
  activeStreamSessions.set(userId, Date.now());
}

function endStreamSession(userId, username) {
  const startedAt = activeStreamSessions.get(userId);
  if (!startedAt) return;
  addStreamTime(userId, username, elapsedSeconds(startedAt));
  activeStreamSessions.delete(userId);
}

function startEarningSession(userId) {
  if (activeEarningSessions.has(userId)) return;
  activeEarningSessions.set(userId, Date.now());
  channelSnapshot.set(userId, snapshotChannelConfig(userId));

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
  settleEarningWindow(userId, username, startedAt, Date.now());
  activeEarningSessions.delete(userId);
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

// Izoluje błąd zapisu dla JEDNEJ osoby, żeby nie przerwał pętli i nie zablokował rozliczenia
// reszty (bez tego jeden nieudany zapis w setIntervalu zatrzymywałby flush dla wszystkich
// pozostałych użytkowników w tym ticku, a wyjątek poleciałby dalej jako niezłapany).
function safely(userId, fn) {
  try {
    fn();
  } catch (error) {
    console.error(`Błąd rozliczenia dla użytkownika ${userId}:`, error);
  }
}

// Zapisuje wszystkie aktywne sesje do bazy, np. przy zamykaniu bota.
// Kolejność ma znaczenie: earning musi rozliczyć się PRZED zamknięciem sesji głosowej,
// bo mnożnik kanału jest odczytywany z wciąż aktywnej sesji głosowej danej osoby.
function flushAll(getUsername) {
  for (const userId of [...activeEarningSessions.keys()]) {
    safely(userId, () => endEarningSession(userId, getUsername(userId)));
  }
  for (const userId of [...activeVoiceSessions.keys()]) {
    safely(userId, () => endVoiceSession(userId, getUsername(userId)));
  }
  for (const userId of [...activeStreamSessions.keys()]) {
    safely(userId, () => endStreamSession(userId, getUsername(userId)));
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
    safely(userId, () => {
      const shouldEarn = !session.muted && getChannelConfig(session.channelId).earning_enabled !== 0;
      const isEarning = activeEarningSessions.has(userId);
      if (shouldEarn && !isEarning) {
        startEarningSession(userId);
      } else if (!shouldEarn && isEarning) {
        endEarningSession(userId, getUsername(userId));
      }
    });
  }

  for (const [userId, session] of activeVoiceSessions) {
    safely(userId, () => {
      const seconds = Math.floor((now - session.joinedAt) / 1000);
      if (seconds > 0) {
        addVoiceTime(userId, getUsername(userId), session.channelId, session.channelName, seconds);
        session.joinedAt = now;
      }
    });
  }

  for (const [userId, startedAt] of activeStreamSessions) {
    safely(userId, () => {
      const seconds = Math.floor((now - startedAt) / 1000);
      if (seconds > 0) {
        addStreamTime(userId, getUsername(userId), seconds);
        activeStreamSessions.set(userId, now);
      }
    });
  }

  // WAŻNE: to samo settleEarningWindow, które woła checkpointEarning/endEarningSession - dzięki
  // temu okresowy flush poprawnie dzieli okno na granicy wygaśnięcia buffa owocowego dokładnie
  // tak samo, jak zrobiłby to zaplanowany timer, gdyby zdążył odpalić się pierwszy.
  for (const [userId, startedAt] of activeEarningSessions) {
    safely(userId, () => {
      if (now > startedAt) {
        settleEarningWindow(userId, getUsername(userId), startedAt, now);
        activeEarningSessions.set(userId, now);
      }
    });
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
