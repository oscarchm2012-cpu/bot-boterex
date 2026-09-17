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

// Wymagania do ręcznego ulepszenia peta o etap (/ulepszpeta) - klucz to etap DOCELOWY. Etap 1 jest
// darmowy (start po /odbierzpeta, bez wpisu tutaj) - pet już nie ewoluuje automatycznie z
// poziomem, trzeba świadomie kupić każdy kolejny etap, mając zarówno wymagany poziom, jak i pieniądze.
const PET_UPGRADE_REQUIREMENTS = {
  2: { level: 11, price: 1000 },
  3: { level: 21, price: 2000 },
  4: { level: 31, price: 3500 },
  5: { level: 41, price: 5500 },
  6: { level: 51, price: 8000 },
  7: { level: 61, price: 11000 },
  8: { level: 71, price: 14500 },
  9: { level: 81, price: 18500 },
  10: { level: 91, price: 23000 },
  11: { level: 101, price: 28000 },
  12: { level: 111, price: 33500 },
  13: { level: 121, price: 39500 },
  14: { level: 131, price: 46000 },
  15: { level: 141, price: 53000 },
};

module.exports = {
  formatDuration,
  formatDurationShort,
  formatMoney,
  computeXp,
  computeLevel,
  computeMoneyMultiplier,
  getEvolutionName,
  EVOLUTION_NAMES,
  MAX_EVOLUTION_STAGE,
  PET_UPGRADE_REQUIREMENTS,
};
