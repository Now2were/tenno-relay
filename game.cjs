const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execute = promisify(execFile);
const WARFRAME = 8954;
const FEATURES = ['game_info', 'match_info'];
const CATEGORY_LABELS = {
  Suits: 'Варфреймы', LongGuns: 'Основное оружие', Pistols: 'Вторичное оружие',
  Melee: 'Ближний бой', Sentinels: 'Компаньоны', SentinelWeapons: 'Оружие компаньонов',
  KubrowPets: 'Компаньоны', SpaceSuits: 'Арчвинги', SpaceGuns: 'Арчоружие',
  SpaceMelee: 'Арчоружие', MechSuits: 'Некрамехи', Hoverboards: 'K-драйвы',
  CrewShips: 'Рейлджек', OperatorAmps: 'Усилители', SpecialItems: 'Особые предметы',
  MiscItems: 'Ресурсы', FusionTreasures: 'Аятан', Consumables: 'Расходники',
  Recipes: 'Чертежи', PendingRecipes: 'Кузница', RawUpgrades: 'Моды',
  Upgrades: 'Моды', WeaponSkins: 'Облики оружия', SuitSkins: 'Облики варфреймов',
  Decorations: 'Украшения', Relics: 'Реликвии',
};

function parseJson(value) {
  if (typeof value !== 'string') return value;
  if (value.length > 16_000_000) return null;
  try { return JSON.parse(value); } catch { return null; }
}

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function count(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function gameName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  return name && name.length <= 96 && !/[\x00-\x1f\x7f]/.test(name) ? name : null;
}

function itemName(itemType) {
  return itemType.split('/').pop().replace(/([a-z0-9])([A-Z])/g, '$1 $2').replaceAll('_', ' ');
}

function gameRef(itemType) {
  const name = typeof itemType === 'string' ? itemType.trim() : '';
  if (!name || name.length > 512 || /[\x00-\x1f\x7f]/.test(name)) return null;
  return name.startsWith('Lotus/') ? `/${name}` : name;
}

function getInventoryRows(inventory) {
  const experienceByItem = new Map();
  for (const entry of Array.isArray(inventory.XPInfo) ? inventory.XPInfo : []) {
    const key = gameRef(entry?.ItemType ?? entry?.Type);
    if (key) experienceByItem.set(key, entry);
  }

  const rows = new Map();
  for (const [collection, category] of Object.entries(CATEGORY_LABELS)) {
    const entries = inventory[collection];
    if (!Array.isArray(entries)) continue;
    for (const rawEntry of entries) {
      const entry = record(rawEntry) ?? { ItemType: rawEntry };
      const key = gameRef(entry.ItemType ?? entry.Type ?? entry.RecipeType ?? entry.UpgradeType);
      if (!key) continue;
      const resolved = experienceByItem.get(key);
      const rank = count(entry.Rank ?? entry.Level ?? resolved?.Rank ?? resolved?.Level);
      const experience = count(entry.XP ?? entry.Experience ?? resolved?.XP);
      const explicitMastery = entry.Mastered ?? resolved?.Mastered;
      const maxRank = count(entry.MaxRank ?? resolved?.MaxRank);
      const rankMastered = rank !== null && maxRank > 0 ? rank >= maxRank : null;
      const mastered = typeof explicitMastery === 'boolean' ? explicitMastery : rankMastered;
      const resolvedCategory = /\/Projections\//i.test(key) ? CATEGORY_LABELS.Relics : category;
      const rowKey = `${key}|${resolvedCategory}|${rank ?? ''}`;
      const quantity = count(entry.ItemCount ?? entry.Count ?? entry.Quantity) ?? 1;
      const existing = rows.get(rowKey);
      if (existing) {
        existing.quantity += quantity;
        continue;
      }
      rows.set(rowKey, {
        key: rowKey, gameRef: key, name: itemName(key), category: resolvedCategory, collection,
        quantity, rank, experience, mastered,
      });
    }
  }
  return [...rows.values()];
}

function emptyStats() {
  return { credits: null, platinum: null, ducats: null, endo: null, masteryRank: null, masteryExperience: null };
}

function normalizeInventory(value) {
  const wrapper = record(parseJson(value));
  const inventory = record(parseJson(wrapper?.InventoryJson)) ?? wrapper;
  if (!inventory) return null;
  const stats = {
    credits: count(inventory.RegularCredits ?? inventory.Credits),
    platinum: count(inventory.PremiumCredits ?? inventory.Platinum),
    ducats: count(inventory.PrimeTokens ?? inventory.Ducats),
    endo: count(inventory.FusionPoints ?? inventory.Endo),
    masteryRank: count(inventory.PlayerLevel ?? inventory.MasteryRank),
    masteryExperience: count(inventory.MasteryXP ?? inventory.MasteryExperience),
  };
  const rows = getInventoryRows(inventory);
  if (!rows.length && Object.values(stats).every(value => value === null) &&
      !Object.keys(CATEGORY_LABELS).some(key => Array.isArray(inventory[key]))) return null;
  return { inventory: rows, stats };
}

function getUpdate(update) {
  const response = record(parseJson(update));
  const info = record(parseJson(response?.info)) ?? response;
  if (!info) return {};
  const gameInfo = record(parseJson(info.game_info));
  const matchInfo = record(parseJson(info.match_info));
  let username = info.key === 'username' ? info.value ?? info.data ?? null : undefined;
  if (Object.hasOwn(info, 'username')) username = info.username;
  if (gameInfo && Object.hasOwn(gameInfo, 'username')) username = gameInfo.username;
  const inventory = matchInfo?.inventory ?? gameInfo?.inventory ?? info.inventory ?? (info.key === 'inventory' ? info.value ?? info.data : undefined);
  const highlighted = matchInfo?.highlighted ?? info.highlighted ?? (info.key === 'highlighted' ? info.value ?? info.data : undefined);
  return { username, inventory, highlighted };
}

async function detectWarframeProcess() {
  if (process.platform !== 'win32') return false;
  const tasklist = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tasklist.exe');
  const { stdout } = await execute(tasklist, ['/FO', 'CSV', '/NH', '/FI', 'IMAGENAME eq Warframe*'], {
    windowsHide: true, timeout: 4_000,
  });
  return /^"Warframe(?:\.x64(?:\.dx12)?)?\.exe","\d+"/im.test(stdout);
}

function createGameMonitor(app, onUpdate = () => {}, detectProcess = detectWarframeProcess) {
  let state = { running: false, source: 'process', status: 'waiting', username: null,
    inventory: [], stats: emptyStats(), highlighted: null, updatedAt: null, lastError: null };
  let subscriptions = [];
  let timer;
  let monitoring = false;
  let polling = false;
  let readingGep = false;
  let packageFailure = false;
  let gep;
  let subscribing;
  let revision = 0;
  let lastProcessedInventory;

  function publish(changes) {
    if (Object.entries(changes).every(([key, value]) => Object.is(value, state[key]))) return;
    state = { ...state, ...changes };
    onUpdate(state);
  }

  function reset() {
    if (!state.running && state.status === 'waiting') return;
    ++revision;
    lastProcessedInventory = undefined;
    publish({ running: false, status: 'waiting', username: null, inventory: [], stats: emptyStats(),
      highlighted: null, updatedAt: null, lastError: null });
  }

  function onInfo(update) {
    const { username, inventory, highlighted } = getUpdate(update);
    const changes = {};
    if (username !== undefined) {
      changes.username = gameName(username);
      if (changes.username !== state.username && state.username) {
        lastProcessedInventory = undefined;
        Object.assign(changes, { inventory: [], stats: emptyStats(), highlighted: null, updatedAt: null });
      }
    }
    if (inventory !== undefined && inventory !== lastProcessedInventory) {
      const parsed = normalizeInventory(inventory);
      if (parsed) {
        lastProcessedInventory = inventory;
        Object.assign(changes, parsed, { updatedAt: new Date().toISOString() });
      }
    }
    if (highlighted !== undefined) {
      const entry = record(parseJson(highlighted));
      const key = gameRef(entry?.name);
      changes.highlighted = key ? { key, name: itemName(key) } : null;
    }
    if (!Object.keys(changes).length) return;
    const activeUsername = Object.hasOwn(changes, 'username') ? changes.username : state.username;
    publish({ ...changes, running: true, source: 'overwolf', status: activeUsername ? 'connected' : 'syncing', lastError: null });
  }

  async function getGepInfo() {
    if (!gep || !state.running || readingGep || !monitoring) return;
    const previousRevision = revision;
    readingGep = true;
    try {
      const info = await gep.getInfo(WARFRAME);
      if (monitoring && previousRevision === revision) onInfo(info);
    } catch { /* The game can be detected before GEP has information. */ }
    finally { readingGep = false; }
  }

  function listen(emitter, event, listener) {
    emitter.on(event, listener);
    subscriptions.push(() => emitter.removeListener(event, listener));
  }

  function setGepError(message) {
    publish({ status: 'unavailable', lastError: message });
  }

  async function subscribeGep() {
    if (!gep || !monitoring) return;
    if (subscribing) return subscribing;
    const activeGep = gep;
    subscribing = (async () => {
      try {
        const result = await activeGep.setRequiredFeatures(WARFRAME, FEATURES);
        if (result?.success === false) throw new Error('Warframe features unavailable');
        if (monitoring && gep === activeGep) await getGepInfo();
      } catch {
        if (monitoring && gep === activeGep && state.running) setGepError('Overwolf не смог подписаться на события Warframe');
      }
    })();
    try { await subscribing; }
    finally { subscribing = undefined; }
  }

  function attachGep(manager) {
    if (!manager?.gep || manager.gep === gep) return;
    gep = manager.gep;
    packageFailure = false;
    publish({ source: 'overwolf', status: state.running ? 'syncing' : 'waiting', lastError: null });
    listen(gep, 'new-info-update', (_event, gameId, data) => {
      if (gameId !== WARFRAME) return;
      ++revision;
      onInfo(data);
    });
    listen(gep, 'game-detected', async (event, gameId) => {
      if (gameId !== WARFRAME) return;
      ++revision;
      try {
        event.enable();
        publish({ running: true, status: state.username ? 'connected' : 'syncing', lastError: null });
        await subscribeGep();
      } catch {
        if (monitoring) setGepError('Overwolf не смог включить события Warframe');
      }
    });
    listen(gep, 'game-exit', (_event, gameId) => {
      if (gameId === WARFRAME) reset();
    });
    listen(gep, 'elevated-privileges-required', (_event, gameId) => {
      if (gameId === WARFRAME) setGepError('Запустите игру с тем же уровнем прав, что и Tenno Relay');
    });
    listen(gep, 'error', (_event, gameId) => {
      if (gameId === WARFRAME) setGepError('События Warframe временно недоступны');
    });
    void subscribeGep();
  }

  async function poll() {
    if (polling) return;
    const previousRevision = revision;
    polling = true;
    try {
      const running = await detectProcess();
      if (!monitoring || previousRevision !== revision) return;
      if (!running) reset();
      else if (!state.running) publish({ running: true, status: gep ? 'syncing' : packageFailure ? 'unavailable' : 'process-only' });
      if (running) await getGepInfo();
    } catch {
      if (monitoring && !state.running) publish({ status: 'unavailable', lastError: 'Не удалось проверить процесс Warframe' });
    } finally { polling = false; }
  }

  function start() {
    if (monitoring) return;
    monitoring = true;
    const manager = app?.overwolf?.packages;
    if (manager?.on) {
      listen(manager, 'ready', (_event, name) => {
        if (name === 'gep') attachGep(manager);
      });
      listen(manager, 'failed-to-initialize', (_event, name) => {
        if (name !== 'gep') return;
        packageFailure = true;
        setGepError('Пакет Overwolf GEP недоступен');
      });
      attachGep(manager);
    }
    timer = setInterval(poll, 5_000);
    timer.unref?.();
    void poll();
  }

  function stop() {
    monitoring = false;
    ++revision;
    clearInterval(timer);
    for (const unsubscribe of subscriptions) unsubscribe();
    subscriptions = [];
    gep = undefined;
    reset();
  }

  async function refresh() {
    await poll();
    if (state.running && gep && state.status !== 'connected') await subscribeGep();
    return state;
  }

  return { start, stop, refresh, getSnapshot: () => state };
}

module.exports = { createGameMonitor, normalizeInventory, detectWarframeProcess };
