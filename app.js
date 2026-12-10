import { mountSignal } from './signal.js';
import { rotationGuide, rewardRotation } from './rotations.js';
import { mountLootRoute } from './loot-route.js';
import { createGameHistory } from './game-history.js';

const api = window.relay;
const screen = document.querySelector('#screen');
const names = {
  overview: 'Обзор', inventory: 'Инвентарь', mastery: 'Мастерство', relics: 'Реликвии',
  route: 'Маршрут добычи', market: 'Рынок', stats: 'Статистика', settings: 'Настройки'
};
const phases = {
  waiting: 'Warframe не запущена',
  'process-only': 'Игра запущена · нужен Overwolf GEP',
  syncing: 'Ожидание данных игры',
  connected: 'Игровой профиль подключён',
  unavailable: 'Игровые события недоступны'
};
const currencies = { credits: 'Кредиты', platinum: 'Платина', ducats: 'Дукаты', endo: 'Эндо' };
const formatter = new Intl.NumberFormat('ru');
const timestamp = new Intl.DateTimeFormat('ru', { dateStyle: 'short', timeStyle: 'short' });
const gameHistory = createGameHistory(localStorage);
let game = { running: false, status: 'waiting' };
let world;
let worldError;
let worldRequest;
let page = '';
let disposeSignal;
let windowAnimating = false;
let inventoryFilter = '';
let rewardOptions = [];
let quoteCache = {};

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
const number = value => Number.isFinite(value) ? formatter.format(value) : '—';
const date = value => value && Number.isFinite(new Date(value).valueOf()) ? timestamp.format(new Date(value)) : '—';
const $ = selector => document.querySelector(selector);
function put(selector, value) {
  const element = $(selector);
  if (element) element.textContent = value;
}

function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function panel(title, body, text = '') {
  return `<section class="panel relay-panel"><header><h2>${escape(title)}</h2>${text ? `<p class="muted">${escape(text)}</p>` : ''}</header>${body}</section>`;
}

function empty(text) {
  return `<div class="empty relay-empty">${escape(text)}</div>`;
}

function art(provider, file) {
  const url = file ? `relay-art://${provider}/${String(file).split('/').map(encodeURIComponent).join('/')}` : '';
  return `<span class="item-art" aria-hidden="true"><svg><use href="#i-inventory"/></svg>${url ? `<img src="${escape(url)}" alt="" loading="lazy" decoding="async">` : ''}</span>`;
}

function itemLabel(label, file, provider = 'wfcd') {
  return `<span class="item-label">${art(provider, file)}<span>${escape(label)}</span></span>`;
}

function table(head, rows, firstCell) {
  if (!rows.length) return empty('Записей пока нет.');
  return `<div class="table-wrap"><table class="relay-table"><thead><tr>${head.map(cell => `<th scope="col">${escape(cell)}</th>`).join('')}</tr></thead><tbody>${rows.map((row, rowIndex) => `<tr>${row.map((cell, index) => `<td>${index === 0 && firstCell ? firstCell(cell, rowIndex) : escape(cell ?? '—')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function updateHeader() {
  const status = phases[game.status] ?? phases.waiting;
  put('#game-status', status);
  $('#game-status')?.classList.toggle('is-online', game.status === 'connected');
  put('#player-name', game.username || 'Ник не получен');
}

function overviewMetrics() {
  put('#metric-inventory', game.username && game.updatedAt ? number(game.inventory?.length) : '—');
  put('#metric-mastery', number(game.stats?.masteryRank));
  put('#metric-sessions', number(gameHistory.list().length));
  put('#overview-status', game.username ? `${game.username} · ${game.updatedAt ? 'данные обновлены' : 'ожидаем инвентарь'}`
    : phases[game.status] ?? phases.waiting);
  put('#active-fissures', number(world?.fissures.length));
  put('#overview-world', world ? (world.traders.length ? 'Расписание Баро доступно' : 'Нет данных о Баро')
    : worldError ? 'Источник событий недоступен' : 'Загружаем состояние мира');
  const list = $('#overview-fissures');
  list?.replaceChildren(...(world?.fissures ?? []).slice(0, 3).map(item => {
    const row = document.createElement('li');
    row.textContent = item.node;
    const tier = document.createElement('span');
    tier.textContent = item.tier;
    row.append(tier);
    return row;
  }));
}

function mountOverview() {
  screen.append($('#overview-template').content.cloneNode(true));
  const canvas = $('#relay-signal');
  disposeSignal = mountSignal(canvas, canvas.parentElement);
  $('#launch-game')?.addEventListener('click', runGame);
  $('#refresh-world')?.addEventListener('click', () => void loadWorld(true));
  overviewMetrics();
  void loadWorld();
}

async function runGame() {
  try { await api.launch(); }
  catch { showNotice('Не удалось открыть Steam. Запустите Warframe из своей библиотеки.'); }
}

function showNotice(message) {
  let notice = $('#relay-notice');
  if (!notice) {
    notice = document.createElement('div');
    notice.id = 'relay-notice';
    notice.setAttribute('role', 'status');
    document.body.append(notice);
  }
  notice.textContent = message;
  clearTimeout(showNotice.timer);
  showNotice.timer = setTimeout(() => notice.remove(), 5500);
}

function renderInventory() {
  const items = game.username && game.updatedAt ? game.inventory : null;
  screen.innerHTML = panel('Игровой инвентарь',
    `<div class="toolbar"><input id="inventory-filter" type="search" placeholder="Название или категория" aria-label="Поиск по инвентарю"><button id="export-inventory" type="button" ${items?.length ? '' : 'disabled'}>Экспорт CSV</button></div><p class="muted" id="highlighted-item"></p><div id="inventory-table"></div>`,
    items ? `${game.username} · обновлено ${date(game.updatedAt)}`
      : game.username ? 'Ожидание снимка инвентаря Warframe.' : phases[game.status]);
  updateHighlightedItem();
  const input = $('#inventory-filter');
  input.value = inventoryFilter;
  const list = () => {
    const filter = input.value.trim().toLowerCase();
    inventoryFilter = input.value;
    return (items ?? []).filter(item => `${item.name} ${item.category}`.toLowerCase().includes(filter));
  };
  let revision = 0;
  const output = $('#inventory-table');
  const draw = async () => {
    const visible = list();
    const subset = visible.slice(0, 300);
    const currentRevision = ++revision;
    output.innerHTML = table(['Предмет', 'Категория', 'Количество', 'Ранг', 'Опыт'],
      subset.map(item => [item.name, item.category, number(item.quantity), number(item.rank), number(item.experience)]), label => itemLabel(label)) +
      (visible.length > subset.length ? `<p class="muted">Показано ${number(subset.length)} из ${number(visible.length)}. Уточните поиск или выгрузите список.</p>` : '');
    if (!subset.length) return;
    try {
      const artwork = await api.inventoryArtwork(subset.map(({ collection, gameRef }) => ({ collection, gameRef })));
      if (currentRevision !== revision || !output.isConnected) return;
      output.querySelectorAll('tbody td:first-child').forEach((cell, index) => {
        const row = subset[index];
        if (artwork[row.gameRef]) cell.innerHTML = itemLabel(row.name, artwork[row.gameRef]);
      });
    } catch { /* Keep the item list available while the artwork catalogue is offline. */ }
  };
  let filterTimer;
  input.addEventListener('input', () => {
    inventoryFilter = input.value;
    clearTimeout(filterTimer);
    filterTimer = setTimeout(draw, 140);
  });
  $('#export-inventory').onclick = () => download('tenno-relay-inventory.csv', [
    ['Предмет', 'Категория', 'Количество', 'Ранг', 'Опыт'],
    ...list().map(item => [item.name, item.category, item.quantity, item.rank, item.experience])
  ]);
  void draw();
}

function updateHighlightedItem() {
  const label = $('#highlighted-item');
  if (!label) return;
  const item = game.username && game.highlighted?.name;
  label.hidden = !item;
  label.textContent = item ? `Выбрано в игре · ${item}` : '';
}

function download(filename, rows) {
  const csv = rows.map(row => row.map(cell => {
    let value = String(cell ?? '');
    if (/^\s*[=+@-]/.test(value)) value = "'" + value;
    return '"' + value.replaceAll('"', '""') + '"';
  }).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8;' }));
  const anchor = Object.assign(document.createElement('a'), { href: url, download: filename });
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

function renderMastery() {
  const records = (game.username ? game.inventory ?? [] : []).filter(item => item.mastered != null || item.experience != null || item.rank != null);
  const ordered = [...records].sort((a, b) => Number(a.mastered === true) - Number(b.mastered === true));
  screen.innerHTML = panel('Каталог снаряжения',
    '<form id="foundry-form" class="toolbar"><select name="category" aria-label="Категория"><option value="Warframes">Варфреймы</option><option value="Weapons">Оружие</option><option value="Mods">Моды</option><option value="">Всё снаряжение</option></select><input name="query" type="search" placeholder="Например, Volt Prime" aria-label="Название предмета"><button type="submit">Найти</button></form><div id="foundry-results" class="equipment-grid" aria-live="polite"></div>',
    'Откройте карточку, чтобы посмотреть характеристики и состав рецепта.') +
    panel('Прогресс мастерства',
    `<div class="relay-metrics"><span>Ранг <strong>${number(game.stats?.masteryRank)}</strong></span><span>Очки <strong>${number(game.stats?.masteryExperience)}</strong></span><span>Освоено по данным GEP <strong>${records.length ? number(records.filter(item => item.mastered === true).length) : '—'}</strong></span></div>` +
    table(['Предмет', 'Ранг', 'Опыт', 'Освоение'], ordered.slice(0, 150).map(item =>
      [item.name, number(item.rank), number(item.experience), item.mastered === true ? 'Освоен' : item.mastered === false ? 'В процессе' : '—'])),
    'Здесь показан прогресс предметов, для которых игровой источник передал ранг, опыт или статус.');
  const form = $('#foundry-form');
  bindCatalogue('#foundry-form', '#foundry-results', api.equipment, equipmentCards);
  form.elements.category.addEventListener('change', () => form.requestSubmit());
  form.requestSubmit();
}

function bindCatalogue(formSelector, resultsSelector, request, format) {
  $(formSelector).addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const output = $(resultsSelector);
    const button = form.querySelector('button');
    button.disabled = true;
    output.textContent = 'Загружаем каталог…';
    try {
      const rows = await request(form.elements.query.value, form.elements.category?.value);
      output.innerHTML = rows.length ? format(rows) : empty('Совпадений нет.');
    } catch { output.innerHTML = empty('Каталог временно недоступен.'); }
    finally { button.disabled = false; }
  });
}

function equipmentCards(items) {
  const counts = new Map((game.inventory ?? []).map(item => [item.gameRef ?? item.key, item.quantity]));
  return items.slice(0, 15).map(item => {
    const ready = item.components.filter(component => (counts.get(component.gameRef) ?? 0) >= component.quantity).length;
    const summary = [
      Number.isFinite(item.masteryReq) ? `Мастерство ${number(item.masteryReq)}` : '',
      item.rarity ?? '',
      item.polarity ? `Полярность · ${item.polarity}` : '',
      Number.isFinite(item.credits) ? `${number(item.credits)} кредитов` : '',
      item.buildTime > 0 ? `${number(Math.round(item.buildTime / 60))} мин. изготовления` : '',
      game.updatedAt && item.components.length ? `${ready} из ${item.components.length} компонентов в наличии` : ''
    ].filter(Boolean).join(' · ');
    return `<details class="relay-entry equipment-card"><summary>${art('wfcd', item.image)}<span>${escape(item.name)}<small>${escape(item.type || item.category)}</small></span></summary><div class="equipment-detail"><p class="muted">${escape(summary || item.type || item.category)}</p>` +
      (item.components.length ? table(['Компонент', 'Нужно', 'В инвентаре'], item.components.map(component =>
        [component.name, number(component.quantity), game.updatedAt ? number(counts.get(component.gameRef) ?? 0) : '—'])) : '') +
      '</div></details>';
  }).join('');
}

async function loadWorld(refresh = false) {
  if (!refresh && world && Date.now() - Date.parse(world.updatedAt) < 60_000) return;
  if (worldRequest) return worldRequest;
  worldRequest = (async () => {
    try { world = await api.world(); worldError = null; }
    catch (error) { worldError = error; }
    if (page === 'overview') overviewMetrics();
    if (page === 'relics') renderWorld();
  })();
  try { return await worldRequest; }
  finally { worldRequest = null; }
}

function renderWorld() {
  const target = $('#world-feed');
  if (!target) return;
  if (!world) {
    target.innerHTML = empty(worldError ? 'Источник событий сейчас недоступен. Попробуйте обновить позже.' : 'Загружаем события Warframe…');
    return;
  }
  const fissures = world.fissures.filter(fissure => !fissure.endsAt || new Date(fissure.endsAt) > new Date());
  target.innerHTML = table(['Узел', 'Миссия', 'Уровень', 'Режим', 'До'], fissures.map(item => [
    item.node, item.mission, item.tier, item.isHard ? 'Стальной путь' : item.storm ? 'Буря' : 'Обычный', date(item.endsAt)
  ]));
  for (const trader of world.traders) {
    target.insertAdjacentHTML('beforeend', `<h3>${escape(trader.name || 'Баро Ки’Тиир')}</h3><p class="muted">${escape(trader.node)} · ${escape(date(trader.startsAt))} — ${escape(date(trader.endsAt))}</p>` +
      (trader.inventory.length ? table(['Товар', 'Дукаты', 'Кредиты'], trader.inventory.map(item => [item.name, number(item.ducats), number(item.credits)])) : ''));
  }
}

function renderRotation() {
  const mission = $('#rotation-mode').value;
  const step = Number($('#rotation-step').value);
  const defended = Number($('#rotation-conduits').value);
  $('#rotation-conduits-label').hidden = mission !== 'disruption';
  const result = rewardRotation(mission, step, defended);
  put('#rotation-output', result ? `Награда ${step} · Ротация ${result}` : 'Введите номер награды от 1 до 999.');
}

function renderRelics() {
  screen.innerHTML =
    panel('События Warframe', '<button id="reload-world" type="button">Обновить</button><div id="world-feed" aria-live="polite"></div>') +
    panel('Каталог реликвий', '<form id="relic-form" class="toolbar"><input name="query" type="search" required placeholder="Например, Lith A13" aria-label="Название реликвии"><button type="submit">Найти реликвию</button></form><div id="relic-results" aria-live="polite"></div>',
      'Уровни улучшения, возможная добыча и шансы выпадения.') +
    panel('Калькулятор ротаций', `<div class="toolbar"><label>Режим<select id="rotation-mode">${rotationGuide.map(mode =>
      `<option value="${mode.id}">${escape(mode.label)}</option>`).join('')}</select></label><label>Номер награды / раунда<input id="rotation-step" type="number" value="1" min="1" max="999"></label><label id="rotation-conduits-label" hidden>Защищено проводников<select id="rotation-conduits"><option>1</option><option>2</option><option>3</option><option selected>4</option></select></label><output id="rotation-output" aria-live="polite"></output></div>`,
    'В выживании первая награда соответствует 5 минутам. В Сбое укажите номер раунда и число защищённых проводников.') +
    panel('Где добыть награду', '<form id="drops-form" class="toolbar"><input name="query" type="search" required minlength="2" placeholder="Например, Lith A13 или Hydron" aria-label="Название предмета или узла"><button type="submit">Найти в таблицах миссий</button></form><div id="drops-results" aria-live="polite"></div>',
      'Места выпадения, ротации и шансы из официальных таблиц, обработанных WFCD.') +
    panel('Сравнение наград', '<form id="reward-form" class="toolbar"><input name="name" required placeholder="Названия через запятую" aria-label="Названия наград через запятую"><button type="submit">Сравнить</button></form><div id="reward-list" aria-live="polite"></div>',
    'Введите до четырёх названий Warframe.market. Сравнение использует активные предложения о продаже.');
  for (const id of ['rotation-mode', 'rotation-step', 'rotation-conduits']) {
    $(`#${id}`).addEventListener('input', renderRotation);
  }
  renderRotation();
  bindCatalogue('#relic-form', '#relic-results', api.relics, relicCards);
  bindCatalogue('#drops-form', '#drops-results', api.missionDrops, rows => table(
    ['Награда', 'Локация', 'Миссия', 'Ротация', 'Шанс'],
    rows.map(item => [item.name, `${item.planet} · ${item.node}`, item.mission, item.rotation, percent(item.chance)])
  ));
  renderWorld();
  $('#reload-world').onclick = () => void loadWorld(true);
  $('#reward-form').addEventListener('submit', compareRewards);
  showRewards();
  void loadWorld();
}

const probability = new Intl.NumberFormat('ru', { maximumFractionDigits: 2 });
function percent(chance) {
  return Number.isFinite(chance) ? `${probability.format(chance)} %` : '—';
}

function relicCards(relics) {
  return relics.slice(0, 25).map(relic => `<details class="relay-entry"><summary>${itemLabel(`${relic.name} · ${relic.refinement}`, relic.image)}</summary>` +
    table(['Награда', 'Редкость', 'Шанс'], relic.rewards.map(item =>
      [item.name, item.rarity, percent(item.chance)])) + '</details>').join('');
}

function showRewards() {
  if (!$('#reward-list')) return;
  $('#reward-list').innerHTML = rewardOptions.length ? table(['Награда', 'Лучшая цена продажи, пл.'], rewardOptions.map(item => [item.name, number(item.price)])) : '';
}

async function compareRewards(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const requested = [...new Set(form.elements.name.value.split(',').map(name => name.trim()).filter(Boolean))].slice(0, 4);
  if (!requested.length) return;
  form.querySelector('button').disabled = true;
  $('#reward-list').innerHTML = empty('Проверяем предложения…');
  try {
    const results = [];
    for (const name of requested) {
      const matches = await api.search(name);
      const match = matches.find(item => item.name.toLowerCase() === name.toLowerCase()) ?? (matches.length === 1 ? matches[0] : null);
      const prices = match ? await getQuote(match.slug, 'pc') : null;
      results.push({ name: match?.name ?? name, price: prices?.sell?.[0]?.platinum });
    }
    rewardOptions = results.sort((a, b) => (b.price ?? -1) - (a.price ?? -1));
    showRewards();
  } catch {
    const target = $('#reward-list');
    if (target) target.innerHTML = empty('Warframe.market временно недоступен.');
  } finally { form.querySelector('button').disabled = false; }
}

async function getQuote(slug, platform) {
  const key = `${slug}:${platform}`;
  const previous = quoteCache[key];
  if (previous && Date.now() - previous.time < 60_000) return previous.value;
  const value = await api.quotes(slug, platform);
  if (Object.keys(quoteCache).length >= 40) quoteCache = {};
  quoteCache[key] = { time: Date.now(), value };
  return value;
}

function renderMarket() {
  screen.innerHTML = panel('Warframe.market', `<form id="market-form" class="toolbar"><input name="query" type="search" placeholder="Например, Volt Prime Set" required minlength="2" aria-label="Название предмета"><select name="platform" aria-label="Платформа"><option value="pc">PC</option><option value="ps4">PlayStation</option><option value="xbox">Xbox</option><option value="switch">Switch</option></select><button type="submit">Найти</button></form><div id="market-results" class="relay-list"></div><div id="market-quotes" aria-live="polite"></div>`,
    'Поиск по каталогу и просмотр открытых заявок на покупку и продажу.');
  const form = $('#market-form');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const results = $('#market-results');
    const button = form.querySelector('button');
    button.disabled = true;
    $('#market-quotes').textContent = '';
    results.textContent = 'Ищем предметы…';
    try {
      const items = await api.search(form.elements.query.value);
      results.replaceChildren();
      if (!items.length) results.textContent = 'Предметы не найдены.';
      for (const item of items.slice(0, 20)) {
        const option = Object.assign(document.createElement('button'), { type: 'button' });
        option.innerHTML = itemLabel(item.name, item.image, 'market');
        option.onclick = () => void showQuote(item, form.elements.platform.value, option);
        results.append(option);
      }
    } catch { results.textContent = 'Каталог сейчас недоступен.'; }
    finally { button.disabled = false; }
  });
}

let quoteSequence = 0;
async function showQuote(item, platform, button) {
  const target = $('#market-quotes');
  const sequence = ++quoteSequence;
  button.disabled = true;
  target.textContent = 'Загружаем заявки…';
  try {
    const quote = await getQuote(item.slug, platform);
    if (sequence !== quoteSequence || !target.isConnected) return;
    const orders = (title, items) => panel(title, table(['Игрок', 'Платина', 'Количество', 'Статус'],
      items.map(order => [order.name, number(order.platinum), number(order.quantity), ({ ingame: 'В игре', online: 'В сети', offline: 'Не в сети' })[order.status] ?? order.status])));
    target.innerHTML = `<h3>${itemLabel(item.name, item.image, 'market')}</h3><button id="open-market" type="button">Открыть на сайте</button><div class="relay-columns">${orders('Продажа', quote.sell)}${orders('Покупка', quote.buy)}</div>`;
    target.querySelector('#open-market').onclick = () => void api.marketPage(item.slug);
  } catch {
    if (sequence === quoteSequence && target.isConnected) target.textContent = 'Предложения сейчас недоступны.';
  } finally { button.disabled = false; }
}

function graph(records, field) {
  const values = records.map(row => row.values[field]).filter(Number.isFinite);
  if (values.length < 2) return '';
  const low = Math.min(...values);
  const high = Math.max(...values);
  const coordinates = values.map((value, index) =>
    `${(index * 400 / (values.length - 1)).toFixed(2)},${(95 - ((value - low) / (high - low || 1)) * 85).toFixed(2)}`);
  return `<svg class="relay-chart" viewBox="0 0 400 105" role="img" aria-label="Изменение показателя во времени"><polyline points="${coordinates.join(' ')}" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
}

function renderStats() {
  const records = gameHistory.list();
  const statCards = Object.entries(currencies).map(([field, title]) =>
    `<section class="panel relay-panel relay-stat"><h3>${title}</h3><strong>${number(game.username ? game.stats?.[field] : null)}</strong>${graph(records, field)}</section>`);
  const rows = [...records].reverse().map(row => [date(row.time), ...Object.keys(currencies).map(field => number(row.values[field]))]);
  screen.innerHTML = `<div class="relay-stat-grid">${statCards.join('')}</div>` +
    panel('История изменений', records.length
      ? '<button id="history-export" type="button">Экспорт CSV</button>' + table(['Время', ...Object.values(currencies)], rows.slice(0, 100))
      : empty('История заполнится, когда Warframe передаст игровой ник и статистику через Overwolf GEP.'),
    `До 500 последних изменений хранятся на этом компьютере отдельно для каждого игрового ника.${gameHistory.profile ? ` Профиль: ${game.username || gameHistory.profile}.` : ''}`);
  $('#history-export')?.addEventListener('click', () => download('tenno-relay-stats.csv', [['Время', ...Object.values(currencies)], ...rows]));
}

function renderSettings() {
  screen.innerHTML = panel('Работа в фоне', `<label class="relay-checkbox"><input id="background-mode" type="checkbox" ${read('relay:background', true) ? 'checked' : ''}> Продолжать работу в области уведомлений после закрытия окна</label>`,
    'Чтобы полностью завершить работу, выберите «Выйти» в меню значка Tenno Relay.') +
    panel('Окно поверх игры', `<label class="relay-checkbox"><input id="pin-window" type="checkbox" ${read('relay:pin', false) ? 'checked' : ''}> Держать окно Tenno Relay поверх других окон</label>`,
      'Работает поверх игры в оконном или полноэкранном оконном режиме.') +
    panel('Подключение к Warframe', '<p id="sync-details" class="muted" role="status"></p><button id="refresh-game" type="button">Проверить подключение</button>',
      'Запустите Warframe и откройте свой профиль в игре. Tenno Relay автоматически покажет доступные данные.') +
    panel('Хранение на компьютере', '<button id="clear-history" type="button">Удалить историю текущего профиля</button><p class="muted" id="clear-status" role="status"></p>');
  $('#background-mode').onchange = event => {
    write('relay:background', event.target.checked);
    void api.background(event.target.checked);
  };
  updateSyncDetails();
  $('#refresh-game').onclick = async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try { setGame(await api.refreshGame()); }
    catch { put('#sync-details', 'Не удалось проверить подключение.'); }
    finally { button.disabled = false; }
  };
  $('#pin-window').onchange = async event => {
    const checked = await api.pin(event.target.checked);
    write('relay:pin', checked);
  };
  $('#clear-history').onclick = () => {
    if (!gameHistory.profile) { put('#clear-status', 'Пока нет сохранённого игрового профиля.'); return; }
    if (!window.confirm('Удалить сохранённую историю текущего профиля на этом компьютере?')) return;
    gameHistory.clear();
    put('#clear-status', 'История удалена.');
  };
}

function updateSyncDetails() {
  const details = game.lastError || (game.status === 'process-only'
    ? 'Установленная сборка видит процесс. Для инвентаря и статистики нужна сборка Tenno Relay с Overwolf GEP.'
    : phases[game.status] ?? phases.waiting);
  put('#sync-details', details);
}

function navigate(next) {
  if (!(next in names) || next === page) return;
  disposeSignal?.();
  disposeSignal = null;
  page = next;
  put('#page-title', names[next]);
  document.querySelectorAll('[data-page]').forEach(button => {
    if (button.dataset.page === next) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  screen.replaceChildren();
  $('.main').scrollTop = 0;
  screen.dataset.view = next;
  if (next === 'overview') mountOverview();
  if (next === 'inventory') renderInventory();
  if (next === 'mastery') renderMastery();
  if (next === 'relics') renderRelics();
  if (next === 'route') mountLootRoute(screen, api, read, write);
  if (next === 'market') renderMarket();
  if (next === 'stats') renderStats();
  if (next === 'settings') renderSettings();
}

function setGame(next) {
  if (!next) return;
  const profileChanged = game.username !== next.username || game.updatedAt !== next.updatedAt || game.status !== next.status;
  game = next;
  if (profileChanged) gameHistory.record(game);
  updateHeader();
  if (page === 'overview') overviewMetrics();
  if (page === 'mastery' && !document.activeElement?.closest('#foundry-form') && !$('#foundry-results')?.textContent) renderMastery();
  if (page === 'stats') renderStats();
  if (page === 'settings') updateSyncDetails();
  if (page === 'inventory') {
    if (profileChanged) {
      const filter = $('#inventory-filter');
      const focused = document.activeElement === filter;
      renderInventory();
      if (focused) $('#inventory-filter')?.focus();
    } else updateHighlightedItem();
  }
}

async function windowAction(action) {
  if (windowAnimating) return;
  windowAnimating = true;
  let animation;
  try {
    const target = document.querySelector('.app-shell') ?? document.body;
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      animation = target.animate(action === 'minimize'
        ? [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0.1, transform: 'translateY(7vh) scale(.93)' }]
        : [{ opacity: 1 }, { opacity: action === 'close' ? .05 : .55, transform: action === 'close' ? 'scale(.98)' : 'scale(.99)' }],
      { duration: action === 'maximize' ? 110 : 170, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
      await animation.finished;
    }
    await api.window(action);
  } finally {
    animation?.cancel();
    windowAnimating = false;
  }
}

document.querySelectorAll('[data-page]').forEach(button => button.addEventListener('click', () => navigate(button.dataset.page)));
screen.addEventListener('click', event => {
  const shortcut = event.target.closest('[data-open-page]');
  if (shortcut) navigate(shortcut.dataset.openPage);
});
screen.addEventListener('load', event => {
  if (event.target instanceof HTMLImageElement && event.target.parentElement?.classList.contains('item-art')) {
    event.target.classList.add('is-loaded');
  }
}, true);
for (const action of ['minimize', 'maximize', 'close']) {
  $(`#window-${action}`)?.addEventListener('click', () => void windowAction(action));
}
api.onWindow(state => {
  $('#window-maximize')?.setAttribute('aria-label', state.maximized ? 'Восстановить окно' : 'Развернуть');
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    screen.animate([{ opacity: .4, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }], { duration: 210, easing: 'ease-out' });
  }
});
api.onGame(setGame);
void api.game().then(setGame);
void api.background(read('relay:background', true));
void api.pin(read('relay:pin', false));
navigate('overview');

window.relaySmoke = async (preview = 'overview') => {
  const results = [];
  for (const key of Object.keys(names)) {
    navigate(key);
    const main = $('.main');
    results.push({ page: key, rendered: screen.childElementCount > 0, fits: main.scrollWidth <= main.clientWidth + 1 });
  }
  const fixtures = [
    rewardRotation('standard', 4) === 'C',
    rewardRotation('standard', 5) === 'A',
    rewardRotation('arbitration', 7) === 'C',
    rewardRotation('disruption', 3, 4) === 'C',
    rewardRotation('disruption', 1, 4) === 'B'
  ];
  navigate('overview');
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const signal = $('#relay-signal');
  const before = signal.toDataURL();
  const bounds = signal.getBoundingClientRect();
  signal.parentElement.dispatchEvent(new PointerEvent('pointermove', {
    clientX: bounds.left + bounds.width * .82, clientY: bounds.top + bounds.height * .25
  }));
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const signalMoved = before !== signal.toDataURL();
  const example = await api.lootRoute(['Parry', 'Steel Fiber']);
  const routeWorks = example.covered.length === 2 && example.steps.length > 0;
  if (preview === 'route') {
    write('relay:loot-goals', ['Parry', 'Steel Fiber', 'Serration'].map(name => ({ name, done: false })));
  }
  const remote = {};
  for (const [name, promise] of Object.entries({
    world: api.world(),
    market: api.search('Volt Prime Set'),
    relics: api.relics('Lith A1'),
    equipment: api.equipment('Acceltra', 'Weapons'),
    drops: api.missionDrops('Hydron'),
    game: api.game()
  })) {
    try { remote[name] = Boolean(await promise); }
    catch (error) { remote[name] = String(error); }
  }
  const [frames, mods, listings] = await Promise.all([
    api.equipment('Ash', 'Warframes'), api.equipment('Abating Link', 'Mods'), api.search('Volt Prime Set').catch(() => [])
  ]);
  async function checkArt(provider, file) {
    if (!file) return false;
    const container = document.createElement('span');
    container.innerHTML = art(provider, file);
    const img = container.querySelector('img');
    img.loading = 'eager';
    try { await img.decode(); return img.naturalWidth > 0; }
    catch { return false; }
  }
  const images = await Promise.all([
    checkArt('wfcd', frames[0]?.image), checkArt('wfcd', mods[0]?.image), checkArt('market', listings[0]?.image)
  ]);
  navigate(preview === 'mods' ? 'mastery' : preview);
  if (preview === 'mods') {
    const form = $('#foundry-form');
    for (let attempt = 0; attempt < 20 && form.querySelector('button').disabled; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    form.elements.category.value = 'Mods';
    form.requestSubmit();
  }
  if (preview === 'mastery' || preview === 'mods') {
    for (let attempt = 0; attempt < 42 && screen.querySelectorAll('.equipment-card .is-loaded').length < 10; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 200));
    }
  }
  await new Promise(resolve => setTimeout(resolve, 400));
  return { ok: results.every(result => result.rendered && result.fits) && fixtures.every(Boolean) && remote.game === true && signalMoved && routeWorks,
    results, fixtures, signalMoved, routeWorks, remote, images: { warframe: images[0], mod: images[1], market: images[2] } };
};
