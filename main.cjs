const { app, BrowserWindow, Menu, Tray, ipcMain, shell, protocol } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { createGameMonitor } = require('./game.cjs');
const { searchMarket, getQuotes, getWorldState, getEquipment, getInventoryArtwork, getRelics, getMissionDrops } = require('./feeds.cjs');
const { registerAuth } = require('./auth-service.cjs');
const { registerArtwork } = require('./artwork.cjs');
const { getLootGoals, getLootRoute } = require('./loot-plan.cjs');

protocol.registerSchemesAsPrivileged([{ scheme: 'relay-art', privileges: { standard: true, secure: true } }]);

const smoke = process.argv.includes('--relay-smoke');
const screenshotIndex = process.argv.indexOf('--relay-screenshot');
const previewIndex = process.argv.indexOf('--relay-preview');
const icon = path.join(__dirname, 'build', 'icon.png');
let window;
let tray;
let monitor;
let quitting = false;
let keepInTray = true;

function showWindow() {
  if (!window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function createWindow() {
  window = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 850,
    minHeight: 620,
    show: false,
    frame: false,
    icon,
    backgroundColor: '#0a0811',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      devTools: !app.isPackaged
    }
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.on('close', event => {
    if (quitting || !keepInTray || !tray) return;
    event.preventDefault();
    window.hide();
  });
  window.on('closed', () => { window = null; });
  for (const event of ['restore', 'show', 'maximize', 'unmaximize']) {
    window.on(event, () => {
      window.webContents.send('relay:window-state', { maximized: window.isMaximized() });
    });
  }
  window.once('ready-to-show', showWindow);
  return window.loadFile(path.join(__dirname, 'index.html'));
}

function handle(channel, callback) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
      throw new Error('Недоступный источник запроса.');
    }
    return callback(...args);
  });
}

function installHandlers() {
  handle('relay:game', () => monitor.getSnapshot());
  handle('relay:world', () => getWorldState());
  handle('relay:search', query => searchMarket(String(query ?? '').slice(0, 100)));
  handle('relay:equipment', (query, category) => getEquipment(String(query ?? '').slice(0, 100), category));
  handle('relay:inventory-artwork', items => Array.isArray(items) ? getInventoryArtwork(items.slice(0, 300)) : {});
  handle('relay:relics', query => getRelics(String(query ?? '').slice(0, 100)));
  handle('relay:mission-drops', query => getMissionDrops(String(query ?? '').slice(0, 100)));
  handle('relay:loot-goals', query => getLootGoals(String(query ?? '').slice(0, 150)));
  handle('relay:loot-route', targets => getLootRoute(Array.isArray(targets)
    ? targets.slice(0, 6).filter(name => typeof name === 'string').map(name => name.slice(0, 150)) : []));
  handle('relay:quotes', (slug, platform) => {
    if (typeof slug !== 'string' || !/^[a-z0-9_]{1,120}$/.test(slug)) {
      throw new Error('Выберите предмет из результатов поиска.');
    }
    return getQuotes(slug, platform);
  });
  handle('relay:launch', () => shell.openExternal('steam://rungameid/230410'));
  handle('relay:market-page', slug => {
    if (typeof slug !== 'string' || !/^[a-z0-9_]{1,120}$/.test(slug)) return;
    return shell.openExternal(`https://warframe.market/items/${slug}`);
  });
  handle('relay:background', enabled => { keepInTray = enabled === true; });
  handle('relay:pin', enabled => {
    window.setAlwaysOnTop(enabled === true);
    return window.isAlwaysOnTop();
  });
  handle('relay:window', action => {
    if (action === 'minimize') window.minimize();
    if (action === 'maximize') {
      if (window.isMaximized()) window.unmaximize();
      else window.maximize();
    }
    if (action === 'close') window.close();
  });
  registerAuth(ipcMain, () => window);
}

async function runSmoke() {
  try {
    const preview = previewIndex >= 0 ? process.argv[previewIndex + 1] : 'overview';
    const result = await window.webContents.executeJavaScript(`window.relaySmoke(${JSON.stringify(preview)})`);
    if (screenshotIndex >= 0 && process.argv[screenshotIndex + 1]) {
      await fs.writeFile(process.argv[screenshotIndex + 1], (await window.webContents.capturePage()).toPNG());
    }
    await fs.writeFile(path.join(app.getPath('userData'), 'smoke-result.json'), JSON.stringify(result, null, 2));
    app.exit(result.ok ? 0 : 1);
  } catch (error) {
    await fs.writeFile(path.join(app.getPath('userData'), 'smoke-result.json'), JSON.stringify({ ok: false, error: String(error) }));
    app.exit(1);
  }
}

if (smoke) app.setPath('userData', path.join(app.getPath('temp'), 'tenno-relay-smoke'));
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.on('before-quit', () => {
    quitting = true;
    monitor?.stop();
  });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(async () => {
    registerArtwork(protocol, path.join(app.getPath('userData'), 'item-artwork'), app.getVersion());
    monitor = createGameMonitor(app, state => {
      if (window && !window.isDestroyed()) window.webContents.send('relay:game-update', state);
    });
    installHandlers();
    if (!smoke) {
      tray = new Tray(icon);
      tray.setToolTip('Tenno Relay');
      tray.setContextMenu(Menu.buildFromTemplate([
        { label: 'Открыть Tenno Relay', click: showWindow },
        { label: 'Выйти', click: () => app.quit() }
      ]));
      tray.on('double-click', showWindow);
    }
    await createWindow();
    monitor.start();
    if (smoke) await runSmoke();
  }).catch(error => {
    console.error(error);
    app.exit(1);
  });
}
