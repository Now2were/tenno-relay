const MARKET_ROOT = 'https://api.warframe.market/v2';
const WORLD_ROOT = 'https://api.warframestat.us/pc';
const WORLD_RAW = 'https://api.warframe.com/cdn/worldState.php';
const ITEMS_ROOT = 'https://raw.githubusercontent.com/WFCD/warframe-items/master/data/json';
const RELIC_DATA = 'https://drops.warframestat.us/data/relics.json';
const DROP_DATA = 'https://drops.warframestat.us/data/missionRewards.json';
const USER_AGENT = `TennoRelay/${require('./package.json').version} (+https://github.com/Now2were/tenno-relay)`;
const equipmentSnapshot = require('./assets/equipment-catalog.json');
const MINUTE = 60_000;
const PLATFORMS = new Set(['pc', 'ps4', 'xbox', 'switch', 'mobile']);
const EQUIPMENT_CATEGORIES = ['Warframes', 'Primary', 'Secondary', 'Melee', 'Archwing', 'Arch-Gun', 'Arch-Melee', 'Pets', 'Sentinels', 'SentinelWeapons'];
const RELIC_IMAGES = { Lith: 'RelicLithA.png', Meso: 'RelicMesoA.png', Neo: 'RelicNeoA.png', Axi: 'RelicAxiA.png', Requiem: 'RelicImmortalC.png' };
const INVENTORY_CATALOGUES = {
  Suits: 'Warframes', LongGuns: 'Primary', Pistols: 'Secondary', Melee: 'Melee',
  SpaceSuits: 'Archwing', SpaceGuns: 'Arch-Gun', SpaceMelee: 'Arch-Melee',
  Upgrades: 'Mods', RawUpgrades: 'Mods', Sentinels: 'Sentinels', SentinelWeapons: 'SentinelWeapons',
  KubrowPets: 'Pets', MiscItems: 'Resources', Relics: 'Relics',
};
const responseCache = new Map();
const loading = new Map();
let lastMarketRequest = 0;
let marketQueue = Promise.resolve();

async function requestJson(url, label, headers = {}) {
  let response;
  try {
    response = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': USER_AGENT, ...headers },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new Error(`${label}: не удалось подключиться`);
  }
  if (!response.ok) throw new Error(`${label}: сервер вернул HTTP ${response.status}`);
  try {
    return await response.json();
  } catch {
    throw new Error(`${label}: неверный формат ответа`);
  }
}

function fromCache(key, duration, getFresh) {
  const cached = responseCache.get(key);
  if (cached?.expiresAt > Date.now()) return Promise.resolve(cached.value);
  if (loading.has(key)) return loading.get(key);
  const pending = getFresh().then(value => {
    responseCache.delete(key);
    responseCache.set(key, { value, expiresAt: Date.now() + duration });
    if (responseCache.size > 200) responseCache.delete(responseCache.keys().next().value);
    return value;
  }).finally(() => loading.delete(key));
  loading.set(key, pending);
  return pending;
}

function requestMarket(path, platform = 'pc', language = 'en') {
  const turn = marketQueue.then(async () => {
    const remaining = 400 - (Date.now() - lastMarketRequest);
    if (remaining > 0) await new Promise(resolve => setTimeout(resolve, remaining));
    lastMarketRequest = Date.now();
    const result = await requestJson(`${MARKET_ROOT}${path}`, 'Warframe.market', {
      Platform: platform, Language: language, Crossplay: 'true',
    });
    if (!result?.data || result.error) throw new Error('Warframe.market: данные недоступны');
    return result.data;
  });
  marketQueue = turn.catch(() => {});
  return turn;
}

function getCatalog(language = 'en') {
  return fromCache(`catalog:${language}`, 360 * MINUTE, async () => {
    const items = await requestMarket('/items', 'pc', language);
    if (!Array.isArray(items)) throw new Error('Warframe.market: каталог недоступен');
    return items.filter(item => typeof item.slug === 'string').map(item => ({
      slug: item.slug,
      name: item.i18n?.[language]?.name ?? item.i18n?.en?.name ?? item.slug.replaceAll('_', ' '),
      gameRef: item.gameRef ?? null,
      tags: Array.isArray(item.tags) ? item.tags : [],
      image: item.i18n?.[language]?.thumb ?? item.i18n?.en?.thumb ?? null,
    }));
  });
}

function itemMatches(items, needle) {
  return items.filter(item => {
    const haystack = `${item.name.toLowerCase()} ${item.slug.replaceAll('_', ' ')}`;
    return needle.split(/\s+/).every(word => haystack.includes(word));
  }).sort((a, b) => {
    const aStarts = a.name.toLowerCase().startsWith(needle);
    const bStarts = b.name.toLowerCase().startsWith(needle);
    return Number(bStarts) - Number(aStarts) || a.name.localeCompare(b.name);
  }).slice(0, 40);
}

async function searchMarket(query) {
  if (typeof query !== 'string') throw new Error('Укажите название предмета');
  const needle = query.trim().toLowerCase().replaceAll('_', ' ').slice(0, 120);
  if (needle.length < 2) return [];
  const language = /[а-яё]/i.test(needle) ? 'ru' : 'en';
  const items = await getCatalog(language);
  return itemMatches(items, needle);
}

function normalizeOrder(order) {
  return {
    name: order.user?.ingameName ?? '—',
    platinum: order.platinum,
    quantity: order.quantity,
    status: order.user?.status ?? 'unknown',
    rank: order.rank ?? null,
    perTrade: order.perTrade ?? null,
  };
}

async function getQuotes(slug, platform = 'pc') {
  if (typeof slug !== 'string' || !/^[a-z0-9_]{1,120}$/.test(slug)) {
    throw new Error('Выберите предмет из результатов поиска');
  }
  if (!PLATFORMS.has(platform)) throw new Error('Неизвестная платформа Warframe.market');
  return fromCache(`quotes:${platform}:${slug}`, MINUTE, async () => {
    const { sell, buy } = await requestMarket(`/orders/item/${slug}/top`, platform);
    if (!Array.isArray(sell) || !Array.isArray(buy)) throw new Error('Warframe.market: заявки недоступны');
    return { slug, platform, sell: sell.map(normalizeOrder), buy: buy.map(normalizeOrder), updatedAt: new Date().toISOString() };
  });
}

function communityFissure(fissure) {
  return {
    id: fissure.id, node: fissure.node, mission: fissure.missionType, tier: fissure.tier,
    startsAt: fissure.activation, endsAt: fissure.expiry,
    storm: !!fissure.isStorm, isHard: !!fissure.isHard,
  };
}

function communityTrader(trader) {
  return {
    id: trader.id, name: trader.character, node: trader.location,
    startsAt: trader.activation, endsAt: trader.expiry,
    inventory: (trader.inventory ?? []).map(item => ({ name: item.item, ducats: item.ducats, credits: item.credits })),
  };
}

function rawDate(value) {
  const amount = Number(value?.$date?.$numberLong ?? value?.$date);
  return Number.isFinite(amount) && Math.abs(amount) <= 8.64e15 ? new Date(amount).toISOString() : null;
}

function readableType(value, prefix = '') {
  return typeof value === 'string' ? value.replace(prefix, '').toLowerCase().replaceAll('_', ' ').replace(/\b[a-z]/g, character => character.toUpperCase()) : '—';
}

function rawFissure(fissure, storm = false) {
  const tier = ['Lith', 'Meso', 'Neo', 'Axi', 'Requiem', 'Omnia'][Number(fissure.Modifier?.slice(5)) - 1];
  return {
    id: fissure._id?.$oid, node: fissure.Node, mission: readableType(fissure.MissionType, 'MT_'),
    tier: tier ?? fissure.Modifier, startsAt: rawDate(fissure.Activation), endsAt: rawDate(fissure.Expiry),
    storm, isHard: !!fissure.Hard,
  };
}

function rawTrader(trader) {
  return {
    id: trader._id?.$oid, name: "Baro Ki'Teer", node: trader.Node,
    startsAt: rawDate(trader.Activation), endsAt: rawDate(trader.Expiry),
    inventory: (trader.Manifest ?? []).map(item => ({
      name: item.ItemType?.split('/').pop() ?? '—', ducats: item.PrimePrice, credits: item.RegularPrice,
    })),
  };
}

async function loadWorldState() {
  const sources = await Promise.allSettled([
    requestJson(`${WORLD_ROOT}/fissures`, 'WarframeStat.us'),
    requestJson(`${WORLD_ROOT}/voidTrader`, 'WarframeStat.us'),
  ]);
  const [fissureResponse, traderResponse] = sources.map(result => result.value);
  if (Array.isArray(fissureResponse) && traderResponse?.id) {
    return { fissures: fissureResponse.map(communityFissure), traders: [communityTrader(traderResponse)], source: 'WarframeStat.us' };
  }
  const raw = await requestJson(WORLD_RAW, 'Warframe World State');
  if (!Array.isArray(raw?.ActiveMissions) || !Array.isArray(raw?.VoidTraders)) {
    throw new Error('Warframe World State: повреждённый ответ сервера');
  }
  return {
    fissures: [...raw.ActiveMissions.map(item => rawFissure(item)), ...(raw.VoidStorms ?? []).map(item => rawFissure(item, true))],
    traders: raw.VoidTraders.map(rawTrader),
    source: 'Warframe World State',
  };
}

async function getWorldState() {
  const snapshot = await fromCache('world', MINUTE, async () => ({ ...await loadWorldState(), updatedAt: new Date().toISOString() }));
  const currentTime = Date.now();
  return { ...snapshot, fissures: snapshot.fissures.filter(fissure => Date.parse(fissure.endsAt) > currentTime) };
}

function foldName(name) {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

async function getRelics(query = '') {
  const needle = typeof query === 'string' ? query.trim().toLowerCase().slice(0, 100) : '';
  const catalog = await fromCache('relics', 360 * MINUTE, async () => {
    const data = await requestJson(RELIC_DATA, 'WarframeStat.us');
    if (!Array.isArray(data?.relics)) throw new Error('WarframeStat.us: нет данных о реликвиях');
    return data.relics.map(relic => ({
      name: `${relic.tier} ${relic.relicName}`, tier: relic.tier, refinement: relic.state,
      image: RELIC_IMAGES[relic.tier] ?? null,
      rewards: (relic.rewards ?? []).map(item => ({ name: item.itemName, rarity: item.rarity, chance: item.chance })),
    }));
  });
  const rank = ['Intact', 'Exceptional', 'Flawless', 'Radiant'];
  return catalog.filter(relic => {
    const combined = `${relic.name} ${relic.refinement}`.toLowerCase();
    if (!needle) return relic.refinement === 'Intact';
    return combined.includes(needle) || foldName(combined).includes(foldName(needle)) && foldName(needle).length > 0;
  }).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) ||
    rank.indexOf(a.refinement) - rank.indexOf(b.refinement)).slice(0, 100);
}

function getEquipmentCategory(category) {
  if (Object.hasOwn(equipmentSnapshot, category)) return Promise.resolve(equipmentSnapshot[category]);
  return fromCache(`equipment:${category}`, 360 * MINUTE, async () => {
    const data = await requestJson(`${ITEMS_ROOT}/${category}.json`, 'WFCD').catch(() =>
      requestJson(`https://cdn.jsdelivr.net/gh/WFCD/warframe-items@master/data/json/${category}.json`, 'WFCD'));
    if (!Array.isArray(data)) throw new Error('WFCD: каталог снаряжения недоступен');
    return data.filter(item => item.name && item.uniqueName).map(item => ({
      name: item.name, gameRef: item.uniqueName, category, type: item.type, masteryReq: item.masteryReq ?? null,
      image: item.imageName ?? null, masterable: item.masterable === true,
      maxRank: item.maxLevelCap ?? (item.category === 'Mods' ? null : 30), credits: item.buildPrice ?? null, buildTime: item.buildTime ?? null,
      rarity: item.rarity ?? null, polarity: item.polarity ?? null,
      components: (item.components ?? []).map(component => ({
        name: component.name ?? component.uniqueName?.split('/').pop() ?? '—',
        gameRef: component.uniqueName, quantity: component.itemCount ?? 1,
      })),
    }));
  });
}

async function getEquipment(query = '', category = '') {
  const needle = typeof query === 'string' ? query.trim().toLowerCase().slice(0, 100) : '';
  const categories = category === 'Weapons' ? ['Primary', 'Secondary', 'Melee'] : category ? [category] : EQUIPMENT_CATEGORIES;
  if (categories.some(name => name !== 'Mods' && !EQUIPMENT_CATEGORIES.includes(name))) throw new Error('Неизвестная категория снаряжения');
  const matches = item =>
    (item.masterable || item.category === 'Mods') &&
    (category !== 'Warframes' || item.type === 'Warframe') &&
    (item.name.toLowerCase().includes(needle) || item.gameRef.toLowerCase().includes(needle));
  const items = categories.flatMap(name => equipmentSnapshot[name] ?? []).filter(matches);
  if (!items.length && !category && needle) {
    const groups = await Promise.allSettled(categories.filter(name => !Object.hasOwn(equipmentSnapshot, name)).map(getEquipmentCategory));
    items.push(...groups.flatMap(group => group.status === 'fulfilled' ? group.value.filter(matches) : []));
    if (!items.length && groups.every(group => group.status === 'rejected')) throw new Error('Каталог WFCD временно недоступен');
  }
  return items.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 100);
}

async function getInventoryArtwork(rows) {
  const items = rows.filter(row => row && Object.hasOwn(INVENTORY_CATALOGUES, row.collection) && typeof row.gameRef === 'string');
  const categories = [...new Set(items.map(item => INVENTORY_CATALOGUES[item.collection]))];
  const groups = await Promise.allSettled(categories.map(getEquipmentCategory));
  const catalog = new Map(groups.flatMap(group => group.status === 'fulfilled'
    ? group.value.map(item => [item.gameRef.toLowerCase(), item.image]) : []));
  return Object.fromEntries(items.map(item => [item.gameRef, catalog.get(item.gameRef.toLowerCase()) ?? null]));
}

async function getMissionDrops(query) {
  const words = String(query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length || words.join('').length < 2) return [];
  const catalog = await fromCache('mission-drops', 360 * MINUTE, async () => {
    const data = await requestJson(DROP_DATA, 'WarframeStat.us');
    if (!data?.missionRewards || typeof data.missionRewards !== 'object') {
      throw new Error('WarframeStat.us: нет таблицы наград миссий');
    }
    return Object.entries(data.missionRewards).flatMap(([planet, locations]) =>
      Object.entries(locations ?? {}).flatMap(([node, mission]) => {
        const groups = Array.isArray(mission?.rewards) ? [['—', mission.rewards]] : Object.entries(mission?.rewards ?? {});
        return groups.flatMap(([rotation, rewards]) => Array.isArray(rewards) ? rewards.map(reward => ({
          planet, node, mission: mission.gameMode, rotation, name: reward.itemName, chance: reward.chance,
        })) : []);
      })
    );
  });
  return catalog.filter(row => {
    const terms = `${row.name} ${row.planet} ${row.node} ${row.mission}`.toLowerCase();
    return words.every(word => terms.includes(word));
  }).sort((a, b) => b.chance - a.chance).slice(0, 100);
}

module.exports = { searchMarket, getQuotes, getWorldState, getCatalog, getRelics, getEquipment, getInventoryArtwork, getMissionDrops };
