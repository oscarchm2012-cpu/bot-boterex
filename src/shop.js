const { getShopState, setShopState, getFruitCatalog, getFruit } = require('./database');

function todayDateString() {
  return new Date().toISOString().slice(0, 10);
}

function dateStringAddDays(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function pickRandomFruits(count) {
  const pool = getFruitCatalog();
  const picked = [];
  for (let i = 0; i < count && pool.length > 0; i += 1) {
    const index = Math.floor(Math.random() * pool.length);
    picked.push(pool.splice(index, 1)[0]);
  }
  return picked;
}

function resolveFruitsFromKeys(keys) {
  const fruits = keys.map((key) => getFruit(key)).filter(Boolean);
  return fruits.length === keys.length ? fruits : null;
}

// Zwraca ofertę zaplanowaną na daną datę (np. z góry skonfigurowaną w panelu) albo null,
// jeśli nikt jeszcze niczego dla tego dnia nie ustawił.
function getShopFruitsForDate(date) {
  const state = getShopState(date);
  if (!state) return null;
  return resolveFruitsFromKeys(JSON.parse(state.fruits));
}

// Sklep na dany dzień (domyślnie dzisiejszy) losuje się raz i trzyma tę samą zawartość -
// jeśli admin skonfigurował go wcześniej z góry w panelu, używana jest ta oferta; w przeciwnym
// razie losuje się automatycznie dopiero gdy ten dzień faktycznie nadejdzie.
function getDailyShopFruits() {
  const today = todayDateString();
  const existing = getShopFruitsForDate(today);
  if (existing) return existing;

  const selection = pickRandomFruits(4);
  setShopState(today, selection.map((f) => f.key));
  return selection;
}

// Ręczne ustawienie oferty na dowolną datę (np. z panelu administratora, z wyprzedzeniem).
function setShopFruitsForDate(date, fruitKeys) {
  setShopState(date, fruitKeys);
}

const SHOP_SLOTS = [
  { value: 'wyrozniony', label: 'Wyróżniony', index: 0 },
  { value: 'przedmiot1', label: 'Przedmiot 1', index: 1 },
  { value: 'przedmiot2', label: 'Przedmiot 2', index: 2 },
  { value: 'przedmiot3', label: 'Przedmiot 3', index: 3 },
];

function getShopSlotFruit(slotValue) {
  const slot = SHOP_SLOTS.find((s) => s.value === slotValue);
  if (!slot) return null;
  const fruits = getDailyShopFruits();
  return fruits[slot.index] ?? null;
}

module.exports = {
  getFruits: getFruitCatalog,
  getDailyShopFruits,
  getShopFruitsForDate,
  setShopFruitsForDate,
  todayDateString,
  dateStringAddDays,
  SHOP_SLOTS,
  getShopSlotFruit,
};
