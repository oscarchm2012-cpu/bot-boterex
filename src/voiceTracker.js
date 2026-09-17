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

// userId -> { channelId, channelName, joinedAt }
const activeVoiceSessions = new Map();
// userId -> startedAt (ms)
const activeStreamSessions = new Map();
// userId -> startedAt (ms); aktywna tylko gdy użytkownik jest na VC i nie jest wyciszony
const activeEarningSessions = new Map();

function elapsedSeconds(startedAtMs) {
  return Math.floor((Date.now() - startedAtMs) / 1000);
}

// Mnożnik zarobków = (mnożnik z etapu ewolucji kaczki [wyższy z: etapu z poziomu i etapu
// ręcznie przyznanego] + tymczasowy bonus z aktywnego owocu) × mnożnik kanału głosowego,
// na którym użytkownik obecnie zarabia. Zwraca 0, jeśli kanał w ogóle nie pozwala zarabiać -
// sprawdzane na bieżąco (nie tylko przy starcie sesji), żeby wyłączenie zarabiania przez
// admina w trakcie trwającej sesji natychmiast zatrzymywało wypłaty, a nie dopiero przy
// kolejnej zmianie kanału/wyciszenia.
function currentMoneyMultiplier(userId) {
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

  const fruitBuff = getActiveFruitBuff(userId);
  const fruitBonus = fruitBuff?.bonus ?? 0;

  return (duckMultiplier + fruitBonus) * channelConfig.multiplier;
}

function addEarnedMoney(userId, username, seconds) {
  if (seconds <= 0) return;
  const multiplier = currentMoneyMultiplier(userId);
  addMoney(userId, username, Math.round(seconds * multiplier));
}

function startVoiceSession(userId, channelId, channelName) {
  activeVoiceSessions.set(userId, { channelId, channelName, joinedAt: Date.now() });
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
}

function endEarningSession(userId, username) {
  const startedAt = activeEarningSessions.get(userId);
  if (!startedAt) return;
  activeEarningSessions.delete(userId);
  addEarnedMoney(userId, username, elapsedSeconds(startedAt));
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

// Dopisuje do bazy czas trwających sesji bez ich kończenia (np. co minutę),
// żeby dane nie czekały aż ktoś wyjdzie z kanału / przestanie streamować.
function flushOngoing(getUsername) {
  const now = Date.now();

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

  for (const [userId, startedAt] of activeEarningSessions) {
    // Kanał mógł w międzyczasie przestać pozwalać zarabiać (admin wyłączył to w panelu) -
    // sprawdzamy to przy każdym okresowym rozliczeniu, nie tylko przy starcie sesji, żeby
    // wyłączenie działało natychmiast zamiast dopiero przy zmianie kanału/wyciszenia.
    const session = activeVoiceSessions.get(userId);
    const channelAllows = session ? getChannelConfig(session.channelId).earning_enabled !== 0 : false;
    if (!channelAllows) {
      activeEarningSessions.delete(userId);
      continue;
    }

    const seconds = Math.floor((now - startedAt) / 1000);
    if (seconds > 0) {
      addEarnedMoney(userId, getUsername(userId), seconds);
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
  return Math.round(elapsedSeconds(startedAt) * currentMoneyMultiplier(userId));
}

module.exports = {
  startVoiceSession,
  endVoiceSession,
  startStreamSession,
  endStreamSession,
  startEarningSession,
  endEarningSession,
  flushAll,
  flushOngoing,
  getLiveVoiceSeconds,
  getLiveStreamSeconds,
  getLiveMoney,
};
