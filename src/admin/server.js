require('dotenv').config();
const path = require('path');
const express = require('express');
const repo = require('../database');
const {
  getFruits,
  getShopFruitsForDate,
  setShopFruitsForDate,
  todayDateString,
  dateStringAddDays,
  SHOP_SLOTS,
} = require('../shop');

const SHOP_DAYS_AHEAD = 7;
const {
  formatMoney,
  formatDurationShort,
  computeXp,
  computeLevel,
  getEvolutionName,
  EVOLUTION_NAMES,
} = require('../utils');

const PET_EMOJI = '🦆';

const PORT = process.env.ADMIN_PORT || 3001;

const app = express();
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

function withDerived(user) {
  const xp = computeXp(user.voice_seconds);
  const { level } = computeLevel(xp);
  // Pet już nie ewoluuje automatycznie z poziomem (patrz /ulepszpeta) - etap to wyłącznie to,
  // co faktycznie kupione/przyznane, z bazowym minimum ×1 dla osoby bez żadnego peta.
  const stage = Math.max(1, repo.getHighestPetStage(user.user_id));
  return {
    ...user,
    level,
    evolutionName: getEvolutionName(stage),
    moneyFormatted: formatMoney(user.money),
    voiceFormatted: formatDurationShort(user.voice_seconds),
  };
}

const SORT_OPTIONS = {
  last_seen: { label: 'Ostatnia aktywność', get: (u) => u.last_seen, defaultDir: 'desc' },
  username: { label: 'Alfabetycznie', get: (u) => u.username.toLowerCase(), defaultDir: 'asc' },
  level: { label: 'Poziom', get: (u) => u.level, defaultDir: 'desc' },
  voice_seconds: { label: 'Czas na VC', get: (u) => u.voice_seconds, defaultDir: 'desc' },
  money: { label: 'Pieniądze', get: (u) => u.money, defaultDir: 'desc' },
};

app.get('/', (req, res) => {
  const q = (typeof req.query.q === 'string' ? req.query.q : '').trim();
  // `SORT_OPTIONS[req.query.sort]` samo w sobie NIE wystarcza - dla np. ?sort=toString zwróci
  // odziedziczony Object.prototype.toString (funkcję, więc "prawdziwy"), sort przejdzie walidację
  // jako 'toString', a SORT_OPTIONS['toString'].get jest undefined -> crash panelu przy sortowaniu.
  // hasOwnProperty gwarantuje, że trafiamy tylko we własne, zdefiniowane wyżej klucze.
  const sort = Object.prototype.hasOwnProperty.call(SORT_OPTIONS, req.query.sort) ? req.query.sort : 'last_seen';
  const dir = req.query.dir === 'asc' ? 'asc' : req.query.dir === 'desc' ? 'desc' : SORT_OPTIONS[sort].defaultDir;

  let users = repo.getAllUsers().map(withDerived);

  if (q) {
    const needle = q.toLowerCase();
    users = users.filter(
      (u) => u.username.toLowerCase().includes(needle) || u.user_id.includes(needle),
    );
  }

  const getValue = SORT_OPTIONS[sort].get;
  const dirMultiplier = dir === 'asc' ? 1 : -1;
  users.sort((a, b) => {
    const av = getValue(a);
    const bv = getValue(b);
    if (av < bv) return -1 * dirMultiplier;
    if (av > bv) return 1 * dirMultiplier;
    return 0;
  });

  res.render('dashboard', { users, q, sort, dir, sortOptions: SORT_OPTIONS });
});

app.get('/users/:id', (req, res) => {
  const user = repo.getUserStats(req.params.id);
  if (!user) return res.status(404).render('not-found', { message: 'Nie znaleziono użytkownika.' });

  const inventory = repo.getInventory(req.params.id);
  const pets = repo.getPets(req.params.id);
  const activeFruit = repo.getActiveFruitBuff(req.params.id);
  const fruits = getFruits();

  res.render('user', {
    user: withDerived(user),
    inventory,
    pets,
    activeFruit,
    fruitRemainingMin: activeFruit ? Math.max(1, Math.ceil((activeFruit.expiresAt - Date.now()) / 60000)) : 0,
    fruits,
    evolutionNames: EVOLUTION_NAMES,
    formatDurationShort,
    conflict: req.query.conflict === '1',
  });
});

app.post('/users/:id', (req, res) => {
  const { messagesCount, voiceSeconds, streamSeconds, money, starterPetClaimed, versionAtLoad } = req.body;

  // Ochrona przed nadpisaniem świeższych danych starym formularzem (np. bot w międzyczasie
  // dopisał aktywność/zarobek tej osobie): updateUserStats sam sprawdza ATOMOWO (w warunku
  // samego UPDATE, nie osobnym SELECT-em przed nim) czy `version` wciąż zgadza się z tą sprzed
  // otwarcia formularza. Wcześniejsza wersja porównywała last_seen (rozdzielczość do sekundy)
  // osobnym zapytaniem PRZED zapisem - dwie zmiany w tej samej sekundzie były nierozróżnialne,
  // a między sprawdzeniem a zapisem i tak zostawało okno na wyścig.
  const saved = repo.updateUserStats(req.params.id, {
    messagesCount: Number(messagesCount) || 0,
    voiceSeconds: Number(voiceSeconds) || 0,
    streamSeconds: Number(streamSeconds) || 0,
    money: Number(money) || 0,
    starterPetClaimed: starterPetClaimed === 'on',
    expectedVersion: Number(versionAtLoad),
  });

  if (!saved) {
    res.redirect(`/users/${req.params.id}?conflict=1`);
    return;
  }
  res.redirect(`/users/${req.params.id}`);
});

app.post('/users/:id/buff/clear', (req, res) => {
  repo.clearActiveFruitBuff(req.params.id);
  res.redirect(`/users/${req.params.id}`);
});

app.post('/users/:id/inventory', (req, res) => {
  const { itemKey, quantity } = req.body;
  const fruit = getFruits().find((f) => f.key === itemKey);
  if (fruit) {
    repo.setInventoryQuantity(req.params.id, fruit.key, fruit.name, Number(quantity) || 0);
  }
  res.redirect(`/users/${req.params.id}`);
});

app.post('/users/:id/inventory/:itemKey/delete', (req, res) => {
  repo.deleteInventoryItem(req.params.id, req.params.itemKey);
  res.redirect(`/users/${req.params.id}`);
});

app.post('/users/:id/pets/:petId/delete', (req, res) => {
  repo.deletePet(req.params.id, Number(req.params.petId));
  res.redirect(`/users/${req.params.id}`);
});

app.post('/users/:id/pets', (req, res) => {
  const { petName } = req.body;
  const stageIndex = EVOLUTION_NAMES.indexOf(petName);
  if (stageIndex !== -1) {
    const user = repo.getUserStats(req.params.id);
    const stage = stageIndex + 1;
    repo.claimStarterPet(req.params.id, user?.username ?? req.params.id, petName, PET_EMOJI, stage, true);
  }
  res.redirect(`/users/${req.params.id}`);
});

function buildUpcomingDays() {
  const days = [];
  let cursor = todayDateString();
  for (let i = 0; i < SHOP_DAYS_AHEAD; i += 1) {
    days.push({
      date: cursor,
      label: i === 0 ? 'Dziś' : i === 1 ? 'Jutro' : cursor,
      fruits: getShopFruitsForDate(cursor),
    });
    cursor = dateStringAddDays(cursor, 1);
  }
  return days;
}

app.get('/shop', (req, res) => {
  const fruits = getFruits();
  const days = buildUpcomingDays();
  res.render('shop', { fruits, days, slots: SHOP_SLOTS });
});

app.post('/shop/fruits/:key', (req, res) => {
  const { name, price, durationMin, bonus } = req.body;
  repo.updateFruit(req.params.key, name, Number(price) || 0, Number(durationMin) || 0, Number(bonus) || 0);
  res.redirect('/shop');
});

// Ręczny wybór konkretnego owocu dla każdego z 4 slotów oferty na daną datę.
app.post('/shop/day/:date', (req, res) => {
  const fruitKeys = SHOP_SLOTS.map((slot) => req.body[slot.value]).filter(Boolean);
  if (fruitKeys.length === SHOP_SLOTS.length) {
    setShopFruitsForDate(req.params.date, fruitKeys);
  }
  res.redirect('/shop');
});

app.post('/shop/day/:date/reroll', (req, res) => {
  const fruits = getFruits();
  const pool = [...fruits];
  const selection = [];
  for (let i = 0; i < 4 && pool.length > 0; i += 1) {
    const index = Math.floor(Math.random() * pool.length);
    selection.push(pool.splice(index, 1)[0]);
  }
  setShopFruitsForDate(req.params.date, selection.map((f) => f.key));
  res.redirect('/shop');
});

app.get('/channels', (req, res) => {
  const channels = repo.getAllChannelConfigs();
  res.render('channels', { channels });
});

app.post('/channels/:id', (req, res) => {
  const { channelName, earningEnabled, multiplier } = req.body;
  // Nie `Number(multiplier) || 1` - dla świadomego wyzerowania (mnożnik 0) `||` potraktowałoby 0
  // jako fałszywe i po cichu zapisałoby x1. Przekazujemy surową wartość - setChannelConfig
  // sanitizuje (NaN/±Infinity/ujemne) na poziomie bazy.
  repo.setChannelConfig(req.params.id, channelName, earningEnabled === 'on', multiplier);
  res.redirect('/channels');
});

const LOGS_PAGE_SIZE = 50;

app.get('/logs', (req, res) => {
  const total = repo.countLogEvents();
  const maxPage = Math.max(0, Math.ceil(total / LOGS_PAGE_SIZE) - 1);
  const page = Math.min(Math.max(Number.parseInt(req.query.page, 10) || 0, 0), maxPage);
  const logs = repo.getRecentLogs(LOGS_PAGE_SIZE, page * LOGS_PAGE_SIZE);
  res.render('logs', { logs, page, maxPage, total });
});

app.listen(PORT, () => {
  console.log(`Panel administratora dostępny pod http://localhost:${PORT}`);
});
