function formatDuration(totalSeconds) {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return `${h}h ${m}m ${s}s`;
}

function formatDurationShort(totalSeconds) {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  const s = totalSeconds % 60;
  return `${m}m ${s}s`;
}

function formatMoney(amount) {
  return `$${amount.toLocaleString('pl-PL')}`;
}

const XP_PER_VOICE_SECOND = 1 / 10;
const XP_BASE = 50;
const EVOLUTION_LEVELS_PER_STAGE = 10;
const MAX_EVOLUTION_STAGE = 15;
const MONEY_MULTIPLIER_STEP = 0.5;

// XP liczy się wyłącznie z czasu spędzonego na kanałach głosowych.
function computeXp(voiceSeconds) {
  return Math.floor(voiceSeconds * XP_PER_VOICE_SECOND);
}

// Krzywa poziomów: poziom n wymaga XP_BASE * n^2 łącznego XP.
function computeLevel(xp) {
  const level = Math.floor(Math.sqrt(xp / XP_BASE)) + 1;
  const xpForCurrentLevel = XP_BASE * (level - 1) ** 2;
  const xpForNextLevel = XP_BASE * level ** 2;
  const xpIntoLevel = xp - xpForCurrentLevel;
  const xpNeeded = xpForNextLevel - xpForCurrentLevel;
  return {
    level,
    xpIntoLevel,
    xpNeeded,
    progress: xpNeeded > 0 ? xpIntoLevel / xpNeeded : 1,
  };
}

// Kaczka zmienia wygląd co 10 poziomów, maksymalnie do etapu 15.
function computeEvolutionStage(level) {
  return Math.min(MAX_EVOLUTION_STAGE, Math.floor((level - 1) / EVOLUTION_LEVELS_PER_STAGE) + 1);
}

// Każdy etap ewolucji dodaje +0.50x do mnożnika zarobków na kanale głosowym.
function computeMoneyMultiplier(stage) {
  return 1 + (stage - 1) * MONEY_MULTIPLIER_STEP;
}

const EVOLUTION_NAMES = [
  'Kaczątko',
  'Żółtodziób',
  'Ziomek',
  'Odkrywca',
  'Podróżnik',
  'Poszukiwacz',
  'Giermek',
  'Rycerz',
  'Czempion',
  'Książę',
  'Kaczy Król',
  'Cesarz',
  'Mistyczna Kaczka',
  'Niebiańska Kaczka',
  'Kosmiczna Legenda',
];

function getEvolutionName(stage) {
  const clamped = Math.min(EVOLUTION_NAMES.length, Math.max(1, stage));
  return EVOLUTION_NAMES[clamped - 1];
}

module.exports = {
  formatDuration,
  formatDurationShort,
  formatMoney,
  computeXp,
  computeLevel,
  computeEvolutionStage,
  computeMoneyMultiplier,
  getEvolutionName,
  EVOLUTION_NAMES,
};
