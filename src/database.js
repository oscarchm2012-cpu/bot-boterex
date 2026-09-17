const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');

const dataDir = path.join(__dirname, '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });

const db = new DatabaseSync(path.join(dataDir, 'stats.db'));
db.exec('PRAGMA journal_mode = WAL');

// Owija kilka zapisów w jedną transakcję SQLite - albo wszystkie się powiodą, albo żaden
// (np. odjęcie salda razem z dodaniem przedmiotu do ekwipunku przy zakupie). Zdefiniowana wyżej
// (przed pierwszym użyciem w migracjach schematu poniżej) - deklaracja `function` i tak jest
// hoistowana, ale fizyczna kolejność jest tu ważna dla czytelności.
function withTransaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// Całe tworzenie/migrowanie schematu w jednej transakcji - bez tego awaria procesu (np. brak
// miejsca na dysku) w trakcie kilku kolejnych ALTER TABLE mogłaby zostawić bazę w połowie
// zmigrowanym, niespójnym stanie (np. z nową kolumną, ale bez powiązanych z nią danych),
// z którego przy kolejnym starcie bot już by się nie podniósł w przewidywalny sposób. SQLite,
// w przeciwieństwie do wielu innych baz, obsługuje transakcyjne DDL, więc CREATE/ALTER TABLE da
// się bezpiecznie wycofać.
withTransaction(() => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      user_id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      messages_count INTEGER NOT NULL DEFAULT 0,
      voice_seconds INTEGER NOT NULL DEFAULT 0,
      stream_seconds INTEGER NOT NULL DEFAULT 0,
      first_seen TEXT NOT NULL DEFAULT (datetime('now')),
      last_seen TEXT NOT NULL DEFAULT (datetime('now')),
      version INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS voice_channel_time (
      user_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      channel_name TEXT NOT NULL,
      seconds INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, channel_id)
    );

    CREATE TABLE IF NOT EXISTS pets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      pet_name TEXT NOT NULL,
      pet_emoji TEXT NOT NULL DEFAULT '',
      obtained_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_pets_user ON pets(user_id);

    CREATE TABLE IF NOT EXISTS shop_state (
      shop_date TEXT PRIMARY KEY,
      fruits TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inventory (
      user_id TEXT NOT NULL,
      item_key TEXT NOT NULL,
      item_name TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, item_key)
    );

    CREATE TABLE IF NOT EXISTS eaten_fruits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      item_key TEXT NOT NULL,
      item_name TEXT NOT NULL,
      eaten_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_eaten_fruits_user ON eaten_fruits(user_id);

    CREATE TABLE IF NOT EXISTS fruit_catalog (
      key TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      price INTEGER NOT NULL,
      duration_min INTEGER NOT NULL,
      bonus REAL NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS channel_config (
      channel_id TEXT PRIMARY KEY,
      channel_name TEXT NOT NULL,
      earning_enabled INTEGER NOT NULL DEFAULT 1,
      multiplier REAL NOT NULL DEFAULT 1.0,
      updated_at INTEGER NOT NULL DEFAULT 0
    );

    -- Pełna historia zmian ustawień kanału (nie tylko bieżący stan w channel_config) - potrzebna,
    -- żeby rozliczenie zarobków poprawnie rozbiło okno, gdy MIĘDZY dwoma rozliczeniami admin
    -- zmienił mnożnik więcej niż raz (samo porównanie "migawka sprzed vs stan teraz" widziałoby
    -- tylko ostatnią z tych zmian i zgubiłoby wartości pośrednie) - patrz voiceTracker.js.
    CREATE TABLE IF NOT EXISTS channel_config_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_id TEXT NOT NULL,
      earning_enabled INTEGER NOT NULL,
      multiplier REAL NOT NULL,
      changed_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_channel_config_history ON channel_config_history(channel_id, changed_at);

    -- Log zdarzeń widoczny w panelu administratora (zakładka "Logi") - zakupy, zjedzone owoce,
    -- ewolucje peta, odbiór startowego zwierzaka i akcje administratora (nadpisanie statystyk,
    -- czyszczenie buffa, zmiana konfiguracji kanału/owocu, edycje ekwipunku i zwierząt). Celowo
    -- NIE loguje pojedynczych naliczeń zarobków z VC (co ~10s dla każdej aktywnej osoby) - to
    -- zalałoby log tysiącami wpisów dziennie bez realnej wartości informacyjnej.
    CREATE TABLE IF NOT EXISTS event_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      user_id TEXT,
      username TEXT,
      event_type TEXT NOT NULL,
      message TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_event_log_created ON event_log(id DESC);
  `);

  const DEFAULT_FRUITS = [
    { key: 'malina', name: 'Malina', price: 4, durationMin: 10, bonus: 0.5 },
    { key: 'truskawka', name: 'Truskawka', price: 8, durationMin: 15, bonus: 0.75 },
    { key: 'wisnia', name: 'Wiśnie', price: 13, durationMin: 20, bonus: 1 },
    { key: 'jablko', name: 'Jabłko', price: 20, durationMin: 25, bonus: 1.25 },
    { key: 'gruszka', name: 'Gruszka', price: 29, durationMin: 30, bonus: 1.5 },
    { key: 'pomarancza', name: 'Pomarańcza', price: 39, durationMin: 35, bonus: 1.75 },
    { key: 'cytryna', name: 'Cytryna', price: 50, durationMin: 40, bonus: 2 },
    { key: 'winogrono', name: 'Winogrona', price: 64, durationMin: 45, bonus: 2.25 },
    { key: 'brzoskwinia', name: 'Brzoskwinia', price: 79, durationMin: 50, bonus: 2.5 },
    { key: 'arbuz', name: 'Arbuz', price: 104, durationMin: 60, bonus: 2.75 },
    { key: 'borowka', name: 'Borówki', price: 141, durationMin: 75, bonus: 3 },
    { key: 'ananas', name: 'Ananas', price: 198, durationMin: 90, bonus: 3.5 },
  ];

  if (db.prepare(`SELECT COUNT(*) AS cnt FROM fruit_catalog`).get().cnt === 0) {
    const seedFruit = db.prepare(`
      INSERT INTO fruit_catalog (key, name, price, duration_min, bonus, sort_order)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    DEFAULT_FRUITS.forEach((fruit, index) => {
      seedFruit.run(fruit.key, fruit.name, fruit.price, fruit.durationMin, fruit.bonus, index);
    });
  }

  const userColumns = db.prepare(`PRAGMA table_info(users)`).all();
  if (!userColumns.some((c) => c.name === 'money')) {
    db.exec(`ALTER TABLE users ADD COLUMN money INTEGER NOT NULL DEFAULT 0`);
  }
  if (!userColumns.some((c) => c.name === 'starter_pet_claimed')) {
    db.exec(`ALTER TABLE users ADD COLUMN starter_pet_claimed INTEGER NOT NULL DEFAULT 0`);
  }
  if (!userColumns.some((c) => c.name === 'active_fruit_key')) {
    db.exec(`
      ALTER TABLE users ADD COLUMN active_fruit_key TEXT;
      ALTER TABLE users ADD COLUMN active_fruit_name TEXT;
      ALTER TABLE users ADD COLUMN active_fruit_bonus REAL;
      ALTER TABLE users ADD COLUMN active_fruit_expires_at INTEGER;
    `);
  }
  // Wersja rekordu do wykrywania konfliktów zapisu w panelu administratora (optimistic locking) -
  // sprawdzana ATOMOWO w samym warunku UPDATE (WHERE version = ?), nie osobnym SELECT-em przed
  // zapisem. W przeciwieństwie do last_seen (rozdzielczość do sekundy - dwie zmiany w tej samej
  // sekundzie były nierozróżnialne) rośnie o dokładnie 1 przy każdym zapisie, więc żadna zmiana,
  // nawet w tej samej chwili co inna, nie umknie wykryciu.
  if (!userColumns.some((c) => c.name === 'version')) {
    db.exec(`ALTER TABLE users ADD COLUMN version INTEGER NOT NULL DEFAULT 0`);
  }

  const petColumns = db.prepare(`PRAGMA table_info(pets)`).all();
  if (!petColumns.some((c) => c.name === 'stage')) {
    db.exec(`ALTER TABLE pets ADD COLUMN stage INTEGER NOT NULL DEFAULT 1`);
  }

  // Kolumna dodana już po pierwszym wdrożeniu channel_config - istniejące bazy jej nie mają.
  // Domyślna wartość 0 (epoka) oznacza "nigdy ręcznie nie zmieniane przez admina", co
  // voiceTracker traktuje tak samo jak każdy inny znacznik czasu (patrz channelSnapshot).
  const channelConfigColumns = db.prepare(`PRAGMA table_info(channel_config)`).all();
  if (!channelConfigColumns.some((c) => c.name === 'updated_at')) {
    db.exec(`ALTER TABLE channel_config ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0`);
  }

  // shop_state kiedyś trzymał tylko jeden ("dzisiejszy") wiersz z kolumną id o CHECK(id=1) -
  // migrujemy tę jedną datę do nowego schematu (jeden wiersz na dowolną datę), żeby dało się
  // konfigurować sklep na kilka dni do przodu.
  const shopStateColumns = db.prepare(`PRAGMA table_info(shop_state)`).all();
  if (shopStateColumns.some((c) => c.name === 'id')) {
    db.exec(`ALTER TABLE shop_state RENAME TO shop_state_old`);
    db.exec(`CREATE TABLE shop_state (shop_date TEXT PRIMARY KEY, fruits TEXT NOT NULL)`);
    const oldRows = db.prepare(`SELECT shop_date, fruits FROM shop_state_old`).all();
    const insertMigrated = db.prepare(`INSERT OR REPLACE INTO shop_state (shop_date, fruits) VALUES (?, ?)`);
    for (const row of oldRows) {
      insertMigrated.run(row.shop_date, row.fruits);
    }
    db.exec(`DROP TABLE shop_state_old`);
  }
});

const upsertUser = db.prepare(`
  INSERT INTO users (user_id, username) VALUES (?, ?)
  ON CONFLICT(user_id) DO UPDATE SET username = excluded.username, last_seen = datetime('now')
`);

// `version` rośnie przy każdym z tych zapisów - patrz komentarz przy migracji kolumny `version`
// i przy updateUserStatsStmt niżej.
const bumpMessages = db.prepare(`
  UPDATE users SET messages_count = messages_count + 1, version = version + 1, last_seen = datetime('now') WHERE user_id = ?
`);

const bumpVoiceSeconds = db.prepare(`
  UPDATE users SET voice_seconds = voice_seconds + ?, version = version + 1, last_seen = datetime('now') WHERE user_id = ?
`);

const bumpStreamSeconds = db.prepare(`
  UPDATE users SET stream_seconds = stream_seconds + ?, version = version + 1, last_seen = datetime('now') WHERE user_id = ?
`);

const bumpMoney = db.prepare(`
  UPDATE users SET money = money + ?, version = version + 1, last_seen = datetime('now') WHERE user_id = ?
`);

// `version` musi rosnąć też tutaj - to jedna z dwóch instrukcji (obok bumpMoney) zmieniających
// `money`, pole edytowalne w formularzu admina. Bez tego zakup (spendMoney/buyShopItem) nie
// unieważniał wersji, którą trzymał otwarty formularz, więc jego zapis po zakupie cichcem
// przywracał saldo sprzed zakupu, mimo że przedmiot został już wydany.
const spendMoneyStmt = db.prepare(`
  UPDATE users SET money = money - ?, version = version + 1, last_seen = datetime('now') WHERE user_id = ? AND money >= ?
`);

const upsertVoiceChannelTime = db.prepare(`
  INSERT INTO voice_channel_time (user_id, channel_id, channel_name, seconds) VALUES (?, ?, ?, ?)
  ON CONFLICT(user_id, channel_id) DO UPDATE SET
    seconds = seconds + excluded.seconds,
    channel_name = excluded.channel_name
`);

const selectUser = db.prepare(`SELECT * FROM users WHERE user_id = ?`);
const selectAllUsers = db.prepare(`SELECT * FROM users ORDER BY last_seen DESC`);
const selectUserCount = db.prepare(`SELECT COUNT(*) AS cnt FROM users`);

// Warunkowy zapis (optimistic locking) - `WHERE ... AND version = ?` sprawdza atomowo, w tym
// samym zapytaniu co sam UPDATE, czy rekord nie zmienił się od momentu, gdy admin otworzył
// formularz. Bez tego (np. osobny SELECT porównujący last_seen PRZED wykonaniem UPDATE) zawsze
// zostaje okno czasowe między sprawdzeniem a zapisem, w którym coś innego mogłoby zdążyć
// zmienić rekord - a przy last_seen z rozdzielczością do sekundy dwie zmiany w tej samej
// sekundzie były w ogóle nierozróżnialne. `changes === 0` oznacza konflikt: nic nie zapisano.
const updateUserStatsStmt = db.prepare(`
  UPDATE users SET
    messages_count = ?,
    voice_seconds = ?,
    stream_seconds = ?,
    money = ?,
    starter_pet_claimed = ?,
    version = version + 1,
    last_seen = datetime('now')
  WHERE user_id = ? AND version = ?
`);
const clearActiveFruitBuffStmt = db.prepare(`
  UPDATE users SET
    active_fruit_key = NULL,
    active_fruit_name = NULL,
    active_fruit_bonus = NULL,
    active_fruit_expires_at = NULL
  WHERE user_id = ?
`);
const deleteInventoryItemStmt = db.prepare(`
  DELETE FROM inventory WHERE user_id = ? AND item_key = ?
`);
const setInventoryQuantityStmt = db.prepare(`
  INSERT INTO inventory (user_id, item_key, item_name, quantity) VALUES (?, ?, ?, ?)
  ON CONFLICT(user_id, item_key) DO UPDATE SET
    quantity = excluded.quantity,
    item_name = excluded.item_name,
    updated_at = datetime('now')
`);
const deletePetStmt = db.prepare(`DELETE FROM pets WHERE id = ? AND user_id = ?`);

const markStarterPetClaimed = db.prepare(`
  UPDATE users SET starter_pet_claimed = 1, version = version + 1, last_seen = datetime('now') WHERE user_id = ?
`);
const insertPet = db.prepare(`
  INSERT INTO pets (user_id, pet_name, pet_emoji, stage) VALUES (?, ?, ?, ?)
`);
const selectLatestPet = db.prepare(`
  SELECT * FROM pets WHERE user_id = ? ORDER BY obtained_at DESC, id DESC LIMIT 1
`);
const selectPets = db.prepare(`
  SELECT * FROM pets WHERE user_id = ? ORDER BY obtained_at DESC, id DESC
`);
const selectHighestPetStage = db.prepare(`
  SELECT MAX(stage) AS maxStage FROM pets WHERE user_id = ?
`);
// Pet, który realnie ewoluuje pod /ulepszpeta - "aktywny" to ten z obecnie najwyższym etapem
// (zwykle jedyny, chyba że admin ręcznie dograł dodatkowego z panelu).
const selectHighestPet = db.prepare(`
  SELECT * FROM pets WHERE user_id = ? ORDER BY stage DESC, obtained_at DESC, id DESC LIMIT 1
`);
const updatePetStageStmt = db.prepare(`
  UPDATE pets SET stage = ?, pet_name = ? WHERE id = ? AND user_id = ?
`);

const selectShopState = db.prepare(`SELECT * FROM shop_state WHERE shop_date = ?`);
const upsertShopState = db.prepare(`
  INSERT INTO shop_state (shop_date, fruits) VALUES (?, ?)
  ON CONFLICT(shop_date) DO UPDATE SET fruits = excluded.fruits
`);

const upsertInventoryItem = db.prepare(`
  INSERT INTO inventory (user_id, item_key, item_name, quantity) VALUES (?, ?, ?, ?)
  ON CONFLICT(user_id, item_key) DO UPDATE SET
    quantity = quantity + excluded.quantity,
    item_name = excluded.item_name,
    updated_at = datetime('now')
`);
const selectInventory = db.prepare(`
  SELECT * FROM inventory WHERE user_id = ? AND quantity > 0 ORDER BY item_name ASC
`);
const consumeInventoryItemStmt = db.prepare(`
  UPDATE inventory SET quantity = quantity - ?, updated_at = datetime('now')
  WHERE user_id = ? AND item_key = ? AND quantity >= ?
`);

const insertEatenFruit = db.prepare(`
  INSERT INTO eaten_fruits (user_id, item_key, item_name) VALUES (?, ?, ?)
`);
const selectLatestEatenFruit = db.prepare(`
  SELECT * FROM eaten_fruits WHERE user_id = ? ORDER BY eaten_at DESC, id DESC LIMIT 1
`);

const activateFruitBuffStmt = db.prepare(`
  UPDATE users SET
    active_fruit_key = ?,
    active_fruit_name = ?,
    active_fruit_bonus = ?,
    active_fruit_expires_at = ?
  WHERE user_id = ?
`);
const selectActiveFruitBuff = db.prepare(`
  SELECT
    active_fruit_key AS key,
    active_fruit_name AS name,
    active_fruit_bonus AS bonus,
    active_fruit_expires_at AS expiresAt
  FROM users
  WHERE user_id = ? AND active_fruit_key IS NOT NULL AND active_fruit_expires_at > ?
`);
// W przeciwieństwie do selectActiveFruitBuff NIE filtruje po expires_at > now - używane przez
// voiceTracker do potwierdzenia, że jego zapamiętany (w pamięci, przetrwa nawet wygaśnięcie w
// bazie) bonus wciąż odpowiada temu, co faktycznie jest w bazie, żeby wykryć np. ręczne
// wyczyszczenie buffa z panelu administratora (osobny proces) w trakcie jego trwania.
const selectRawFruitBuff = db.prepare(`
  SELECT active_fruit_key AS key, active_fruit_bonus AS bonus, active_fruit_expires_at AS expiresAt
  FROM users
  WHERE user_id = ? AND active_fruit_key IS NOT NULL
`);

const selectFruitCatalog = db.prepare(`
  SELECT key, name, price, duration_min AS durationMin, bonus
  FROM fruit_catalog
  ORDER BY sort_order ASC
`);
const selectFruit = db.prepare(`
  SELECT key, name, price, duration_min AS durationMin, bonus
  FROM fruit_catalog WHERE key = ?
`);
const updateFruitStmt = db.prepare(`
  UPDATE fruit_catalog SET name = ?, price = ?, duration_min = ?, bonus = ? WHERE key = ?
`);

const selectChannelConfig = db.prepare(`SELECT * FROM channel_config WHERE channel_id = ?`);
const selectAllChannelConfigs = db.prepare(`SELECT * FROM channel_config ORDER BY channel_name ASC`);
// Wywoływane przez bota przy synchronizacji z Discordem - dogrywa nazwę, ale NIE nadpisuje
// ustawień zarabiania/mnożnika, jeśli admin już je skonfigurował.
const syncChannelStmt = db.prepare(`
  INSERT INTO channel_config (channel_id, channel_name, earning_enabled, multiplier, updated_at)
  VALUES (?, ?, 1, 1.0, 0)
  ON CONFLICT(channel_id) DO UPDATE SET channel_name = excluded.channel_name
`);
// `updated_at` zapisywane tylko tutaj (nigdy przez syncChannelStmt) - to jedyny zapis
// odpowiadający realnej decyzji admina, a voiceTracker używa zmiany tego znacznika, żeby
// wykryć edycję z panelu (osobny proces) i rozliczyć zarobki dokładnie od tego momentu, zamiast
// wstecz dla całego jeszcze nierozliczonego okna - patrz channelSnapshot w voiceTracker.js.
const setChannelConfigStmt = db.prepare(`
  INSERT INTO channel_config (channel_id, channel_name, earning_enabled, multiplier, updated_at)
  VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(channel_id) DO UPDATE SET
    channel_name = excluded.channel_name,
    earning_enabled = excluded.earning_enabled,
    multiplier = excluded.multiplier,
    updated_at = excluded.updated_at
`);
const deleteChannelConfigStmt = db.prepare(`DELETE FROM channel_config WHERE channel_id = ?`);

const insertChannelConfigHistory = db.prepare(`
  INSERT INTO channel_config_history (channel_id, earning_enabled, multiplier, changed_at)
  VALUES (?, ?, ?, ?)
`);
// Wszystkie zmiany danego kanału PO `sinceMs` (wyłącznie), rosnąco - voiceTracker odtwarza z nich
// pełny przebieg mnożnika w rozliczanym oknie, więc nawet kilka zmian między dwoma rozliczeniami
// zostanie policzonych osobno zamiast zgubienia wartości pośrednich (patrz komentarz przy tabeli
// channel_config_history).
const selectChannelConfigHistorySince = db.prepare(`
  SELECT earning_enabled, multiplier, changed_at AS changedAt
  FROM channel_config_history
  WHERE channel_id = ? AND changed_at > ?
  ORDER BY changed_at ASC
`);

const insertLogEvent = db.prepare(`
  INSERT INTO event_log (user_id, username, event_type, message) VALUES (?, ?, ?, ?)
`);
const selectRecentLogs = db.prepare(`
  SELECT * FROM event_log ORDER BY id DESC LIMIT ? OFFSET ?
`);
const selectLogCount = db.prepare(`SELECT COUNT(*) AS cnt FROM event_log`);

const RANKABLE_COLUMNS = new Set(['messages_count', 'voice_seconds', 'stream_seconds']);
const topUsersQueries = Object.fromEntries(
  [...RANKABLE_COLUMNS].map((column) => [
    column,
    db.prepare(`SELECT * FROM users ORDER BY ${column} DESC, username ASC LIMIT ? OFFSET ?`),
  ]),
);

function ensureUser(userId, username) {
  upsertUser.run(userId, username);
}

function addMessage(userId, username) {
  ensureUser(userId, username);
  bumpMessages.run(userId);
}

// W transakcji - to dwa osobne zapisy (suma na koncie + rozbicie per kanał). Bez tego, gdyby
// drugi zapis się nie powiódł (np. baza chwilowo zablokowana), pierwszy zostałby już zapisany;
// ponowienie całego wywołania po takim częściowym niepowodzeniu doliczyłoby `seconds` po raz
// drugi do voice_seconds, podwajając naliczony czas.
function addVoiceTime(userId, username, channelId, channelName, seconds) {
  if (seconds <= 0) return;
  withTransaction(() => {
    ensureUser(userId, username);
    bumpVoiceSeconds.run(seconds, userId);
    upsertVoiceChannelTime.run(userId, channelId, channelName, seconds);
  });
}

function addStreamTime(userId, username, seconds) {
  if (seconds <= 0) return;
  ensureUser(userId, username);
  bumpStreamSeconds.run(seconds, userId);
}

function addMoney(userId, username, seconds) {
  if (seconds <= 0) return;
  ensureUser(userId, username);
  bumpMoney.run(seconds, userId);
}

function getUserStats(userId) {
  return selectUser.get(userId);
}

function getAllUsers() {
  return selectAllUsers.all();
}

// Bezpieczna liczba całkowita do zapisu w bazie - NaN/±Infinity (np. z ręcznie spreparowanego
// żądania POST) zamieniane są na `fallback` zamiast trafić wprost do kolumny INTEGER.
function safeInt(n, fallback = 0) {
  return Math.trunc(safeNumber(n, fallback));
}

// Panel administratora: nadpisanie surowych statystyk użytkownika (bez zmiany last_seen logiki
// gry). Zapis jest warunkowy (patrz komentarz przy updateUserStatsStmt) - zwraca `true`, jeśli
// `expectedVersion` wciąż zgadzał się z bieżącą wersją rekordu w momencie zapisu (czyli nic
// innego nie zmieniło go od otwarcia formularza), albo `false`, jeśli wystąpił konflikt i NIC
// nie zostało nadpisane.
function updateUserStats(userId, { messagesCount, voiceSeconds, streamSeconds, money, starterPetClaimed, expectedVersion }) {
  const safeMessages = Math.max(0, safeInt(messagesCount));
  const safeVoice = Math.max(0, safeInt(voiceSeconds));
  const safeStream = Math.max(0, safeInt(streamSeconds));
  const safeMoney = safeInt(money);
  return withTransaction(() => {
    const result = updateUserStatsStmt.run(
      safeMessages,
      safeVoice,
      safeStream,
      safeMoney,
      starterPetClaimed ? 1 : 0,
      userId,
      safeInt(expectedVersion, -1),
    );
    if (result.changes === 0) return false;
    const user = selectUser.get(userId);
    logEvent(
      userId,
      user?.username ?? userId,
      'admin_edit_stats',
      `Panel: nadpisano statystyki - wiadomości=${safeMessages}, VC=${safeVoice}s, stream=${safeStream}s, pieniądze=${safeMoney}$, starter=${starterPetClaimed ? 'tak' : 'nie'}`,
    );
    return true;
  });
}

function clearActiveFruitBuff(userId) {
  withTransaction(() => {
    const user = selectUser.get(userId);
    clearActiveFruitBuffStmt.run(userId);
    logEvent(userId, user?.username ?? userId, 'admin_clear_buff', 'Panel: wyczyszczono aktywny buff owocowy');
  });
}

function deleteInventoryItem(userId, itemKey) {
  withTransaction(() => {
    const user = selectUser.get(userId);
    deleteInventoryItemStmt.run(userId, itemKey);
    logEvent(userId, user?.username ?? userId, 'admin_inventory', `Panel: usunięto "${itemKey}" z ekwipunku`);
  });
}

function setInventoryQuantity(userId, itemKey, itemName, quantity) {
  withTransaction(() => {
    const user = selectUser.get(userId);
    if (quantity <= 0) {
      deleteInventoryItemStmt.run(userId, itemKey);
      logEvent(userId, user?.username ?? userId, 'admin_inventory', `Panel: usunięto "${itemName}" z ekwipunku`);
      return;
    }
    setInventoryQuantityStmt.run(userId, itemKey, itemName, quantity);
    logEvent(userId, user?.username ?? userId, 'admin_inventory', `Panel: ustawiono ilość "${itemName}" na ${quantity}`);
  });
}

function deletePet(userId, petId) {
  withTransaction(() => {
    const user = selectUser.get(userId);
    deletePetStmt.run(petId, userId);
    logEvent(userId, user?.username ?? userId, 'admin_pet', `Panel: usunięto zwierzaka (id ${petId})`);
  });
}

function spendMoney(userId, amount) {
  // Ujemna/zerowa kwota nie może "zarabiać" pieniędzy przez WHERE money >= amount
  // (dla ujemnego amount ten warunek jest prawie zawsze prawdziwy, a odjęcie ujemnej
  // kwoty realnie DODAJE pieniądze).
  if (!(amount > 0)) return false;
  const result = spendMoneyStmt.run(amount, userId, amount);
  return result.changes > 0;
}

function addInventoryItem(userId, username, itemKey, itemName, quantity) {
  if (quantity <= 0) return;
  ensureUser(userId, username);
  upsertInventoryItem.run(userId, itemKey, itemName, quantity);
}

function getInventory(userId) {
  return selectInventory.all(userId);
}

function consumeInventoryItem(userId, itemKey, quantity = 1) {
  const result = consumeInventoryItemStmt.run(quantity, userId, itemKey, quantity);
  return result.changes > 0;
}

function recordEatenFruit(userId, itemKey, itemName) {
  insertEatenFruit.run(userId, itemKey, itemName);
}

function getLatestEatenFruit(userId) {
  return selectLatestEatenFruit.get(userId);
}

// Odjęcie salda i dodanie przedmiotu do ekwipunku w jednej transakcji - albo obie
// operacje się powiodą, albo żadna (bez ryzyka "zapłacił, ale nie dostał przedmiotu").
function buyShopItem(userId, username, itemKey, itemName, price) {
  // Ujemna/zerowa cena nie może "zarabiać" pieniędzy zamiast je kosztować.
  if (!(price > 0)) return false;

  return withTransaction(() => {
    const paid = spendMoneyStmt.run(price, userId, price);
    if (paid.changes === 0) return false;
    ensureUser(userId, username);
    upsertInventoryItem.run(userId, itemKey, itemName, 1);
    logEvent(userId, username, 'purchase', `Kupił(a) "${itemName}" za ${price}$`);
    return true;
  });
}

// Zdjęcie owocu z ekwipunku, zapis do historii i aktywacja buffa (mnożnik na czas) w jednej transakcji.
// Zjedzenie kolejnego owocu w trakcie trwania buffa nadpisuje poprzedni (nie sumują się).
// Zwraca dokładny znacznik czasu wygaśnięcia (do precyzyjnego rozliczenia zarobków w
// voiceTracker) albo `false`, jeśli zjedzenie się nie powiodło (np. brak owocu w ekwipunku).
function eatFruit(userId, itemKey, itemName, bonus, durationMin, quantity = 1) {
  return withTransaction(() => {
    const consumed = consumeInventoryItemStmt.run(quantity, userId, itemKey, quantity);
    if (consumed.changes === 0) return false;
    insertEatenFruit.run(userId, itemKey, itemName);
    const expiresAt = Date.now() + durationMin * 60_000;
    activateFruitBuffStmt.run(itemKey, itemName, bonus, expiresAt, userId);
    const user = selectUser.get(userId);
    logEvent(userId, user?.username ?? userId, 'fruit_eaten', `Zjadł(a) "${itemName}" (+${bonus}x na ${durationMin} min)`);
    return expiresAt;
  });
}

function getActiveFruitBuff(userId) {
  return selectActiveFruitBuff.get(userId, Date.now()) ?? null;
}

// Patrz komentarz przy selectRawFruitBuff - nie filtruje po wygaśnięciu.
function getRawFruitBuff(userId) {
  return selectRawFruitBuff.get(userId) ?? null;
}

function hasClaimedStarterPet(userId) {
  const stats = selectUser.get(userId);
  return Boolean(stats?.starter_pet_claimed);
}

// Oznaczenie startowego peta jako odebranego i dodanie go do ekwipunku zwierząt
// w jednej transakcji. `stage` to gwarantowany minimalny etap ewolucji tego peta
// (np. ręczny grant z panelu admina) - /profil bierze wyższy z: poziomu i tego etapu.
function claimStarterPet(userId, username, petName, petEmoji, stage = 1, isAdminGrant = false) {
  withTransaction(() => {
    ensureUser(userId, username);
    markStarterPetClaimed.run(userId);
    insertPet.run(userId, petName, petEmoji, stage);
    logEvent(
      userId,
      username,
      isAdminGrant ? 'admin_pet' : 'pet_claimed',
      isAdminGrant
        ? `Panel: przyznano zwierzaka "${petName}" na etapie ${stage}`
        : `Odebrał(a) startowego zwierzaka "${petName}"`,
    );
  });
}

function getLatestPet(userId) {
  return selectLatestPet.get(userId);
}

function getPets(userId) {
  return selectPets.all(userId);
}

function getHighestPetStage(userId) {
  return selectHighestPetStage.get(userId)?.maxStage ?? 0;
}

// Zwraca pet, który /ulepszpeta ma faktycznie podnieść o etap - patrz komentarz przy selectHighestPet.
function getHighestPet(userId) {
  return selectHighestPet.get(userId) ?? null;
}

// Odjęcie ceny i podniesienie etapu peta o jeden w jednej transakcji - albo obie operacje się
// powiodą, albo żadna (bez ryzyka "zapłacił, ale pet nie ewoluował"). Zwraca `false`, jeśli
// zabrakło pieniędzy (atomowy warunek w spendMoneyStmt - `price <= 0` traktujemy jak darmowy
// etap 1, gdzie nic nie trzeba płacić).
function upgradePetStage(userId, petId, newStage, newPetName, price) {
  return withTransaction(() => {
    if (price > 0) {
      const paid = spendMoneyStmt.run(price, userId, price);
      if (paid.changes === 0) return false;
    }
    const updated = updatePetStageStmt.run(newStage, newPetName, petId, userId);
    if (updated.changes === 0) return false;
    const user = selectUser.get(userId);
    logEvent(
      userId,
      user?.username ?? userId,
      'pet_upgrade',
      `Ewolucja zwierzaka do etapu ${newStage} (${newPetName}) za ${price}$`,
    );
    return true;
  });
}

function getShopState(shopDate) {
  return selectShopState.get(shopDate);
}

function setShopState(shopDate, fruitKeys) {
  upsertShopState.run(shopDate, JSON.stringify(fruitKeys));
}

function getFruitCatalog() {
  return selectFruitCatalog.all();
}

function getFruit(key) {
  return selectFruit.get(key);
}

// Jak safeInt, ale bez obcinania do całkowitej - dla wartości, które mogą być ułamkowe (bonus).
// `Number(x) || fallback` (poprzedni wariant tej ochrony) NIE łapie ±Infinity - Number('Infinity')
// jest liczbą (a więc "prawdziwą" w sensie ||), więc trafiało wprost do bazy.
function safeNumber(n, fallback) {
  const num = Number(n);
  return Number.isFinite(num) ? num : fallback;
}

// Dopisanie wpisu do logu widocznego w panelu (zakładka "Logi") - patrz komentarz przy tabeli
// event_log. `userId`/`username` mogą być null dla akcji bez konkretnego adresata (np. zmiana
// konfiguracji kanału). Wołane WEWNĄTRZ tej samej transakcji co właściwa zmiana danych (tam,
// gdzie to możliwe), żeby log nigdy nie rozjechał się z rzeczywistym stanem.
function logEvent(userId, username, eventType, message) {
  insertLogEvent.run(userId ?? null, username ?? null, eventType, message);
}

function updateFruit(key, name, price, durationMin, bonus) {
  // Zabezpieczenie na poziomie bazy - niezależnie od tego, skąd przyszło żądanie (panel,
  // bezpośrednie POST), cena/czas/bonus nie mogą wylądować jako ujemne, nieskończone albo NaN
  // wartości, które dałyby się wykorzystać przy zakupie (np. ujemna cena = zarabianie na "zakupie").
  const safePrice = Math.max(0, Math.round(safeNumber(price, 0)));
  const safeDurationMin = Math.max(1, Math.round(safeNumber(durationMin, 1)));
  const safeBonus = Math.max(0, safeNumber(bonus, 0));
  withTransaction(() => {
    updateFruitStmt.run(name, safePrice, safeDurationMin, safeBonus, key);
    logEvent(
      null,
      null,
      'admin_fruit_catalog',
      `Panel: owoc "${name}" (${key}) - cena=${safePrice}$, czas=${safeDurationMin}min, bonus=+${safeBonus}x`,
    );
  });
}

const DEFAULT_CHANNEL_CONFIG = { earning_enabled: 1, multiplier: 1, updated_at: 0 };

// Zwraca zapisaną konfigurację kanału albo domyślną (zarabianie włączone, mnożnik x1),
// jeśli admin nigdy go nie dotknął w panelu.
function getChannelConfig(channelId) {
  return selectChannelConfig.get(channelId) ?? { channel_id: channelId, ...DEFAULT_CHANNEL_CONFIG };
}

function getAllChannelConfigs() {
  return selectAllChannelConfigs.all();
}

// Wywoływane przez bota, żeby dograć nazwę kanału - nie rusza ustawień admina.
function syncChannel(channelId, channelName) {
  syncChannelStmt.run(channelId, channelName);
}

// Wywoływane z panelu administratora - zapisuje konkretne ustawienia kanału.
// Sanitizacja na poziomie bazy: NaN/±Infinity -> domyślny mnożnik x1, ujemne -> 0. Celowo NIE
// używamy `Number(multiplier) || 1` - dla multiplier=0 (świadome wyzerowanie zarobków na kanale
// mnożnikiem, niezależnie od przełącznika earningEnabled) `||` potraktowałoby 0 jako fałszywe
// i po cichu zapisałoby x1 zamiast x0.
function setChannelConfig(channelId, channelName, earningEnabled, multiplier) {
  const safeMultiplier = Math.max(0, safeNumber(multiplier, 1));
  const enabledInt = earningEnabled ? 1 : 0;
  const changedAt = Date.now();
  // Zapis bieżącego stanu i dopisanie go do historii razem w transakcji - inaczej częściowa
  // awaria mogłaby zmienić channel_config bez odpowiadającego mu wpisu w channel_config_history
  // (albo odwrotnie), psując dokładność rozliczeń zarobków opartych o tę historię.
  withTransaction(() => {
    setChannelConfigStmt.run(channelId, channelName, enabledInt, safeMultiplier, changedAt);
    insertChannelConfigHistory.run(channelId, enabledInt, safeMultiplier, changedAt);
    logEvent(
      null,
      null,
      'admin_channel_config',
      `Panel: kanał "${channelName}" (${channelId}) - zarabianie ${enabledInt ? 'włączone' : 'wyłączone'}, mnożnik ×${safeMultiplier}`,
    );
  });
}

// Patrz komentarz przy selectChannelConfigHistorySince.
function getChannelConfigHistorySince(channelId, sinceMs) {
  return selectChannelConfigHistorySince.all(channelId, sinceMs);
}

function deleteChannelConfig(channelId) {
  deleteChannelConfigStmt.run(channelId);
}

function countUsers() {
  return selectUserCount.get().cnt;
}

function getTopUsers(column, limit, offset) {
  if (!RANKABLE_COLUMNS.has(column)) {
    throw new Error(`Nieprawidłowa kolumna rankingu: ${column}`);
  }
  return topUsersQueries[column].all(limit, offset);
}

function getRecentLogs(limit, offset) {
  return selectRecentLogs.all(limit, offset);
}

function countLogEvents() {
  return selectLogCount.get().cnt;
}

module.exports = {
  db,
  ensureUser,
  addMessage,
  addVoiceTime,
  addStreamTime,
  addMoney,
  getUserStats,
  countUsers,
  getTopUsers,
  hasClaimedStarterPet,
  claimStarterPet,
  getLatestPet,
  getPets,
  getHighestPetStage,
  getHighestPet,
  upgradePetStage,
  getShopState,
  setShopState,
  spendMoney,
  addInventoryItem,
  getInventory,
  consumeInventoryItem,
  recordEatenFruit,
  getLatestEatenFruit,
  buyShopItem,
  eatFruit,
  getActiveFruitBuff,
  getRawFruitBuff,
  getAllUsers,
  updateUserStats,
  clearActiveFruitBuff,
  deleteInventoryItem,
  setInventoryQuantity,
  deletePet,
  getFruitCatalog,
  getFruit,
  updateFruit,
  getChannelConfig,
  getAllChannelConfigs,
  getChannelConfigHistorySince,
  syncChannel,
  setChannelConfig,
  deleteChannelConfig,
  logEvent,
  getRecentLogs,
  countLogEvents,
};
