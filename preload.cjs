const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, listener) {
  const callback = (_event, data) => listener(data);
  ipcRenderer.on(channel, callback);
  return () => ipcRenderer.removeListener(channel, callback);
}

contextBridge.exposeInMainWorld('relay', {
  game: () => ipcRenderer.invoke('relay:game'),
  refreshGame: () => ipcRenderer.invoke('relay:refresh-game'),
  world: () => ipcRenderer.invoke('relay:world'),
  search: query => ipcRenderer.invoke('relay:search', query),
  equipment: (query, category) => ipcRenderer.invoke('relay:equipment', query, category),
  inventoryArtwork: items => ipcRenderer.invoke('relay:inventory-artwork', items),
  relics: query => ipcRenderer.invoke('relay:relics', query),
  missionDrops: query => ipcRenderer.invoke('relay:mission-drops', query),
  lootGoals: query => ipcRenderer.invoke('relay:loot-goals', query),
  lootRoute: targets => ipcRenderer.invoke('relay:loot-route', targets),
  quotes: (slug, platform) => ipcRenderer.invoke('relay:quotes', slug, platform),
  launch: () => ipcRenderer.invoke('relay:launch'),
  marketPage: slug => ipcRenderer.invoke('relay:market-page', slug),
  background: enabled => ipcRenderer.invoke('relay:background', enabled),
  pin: enabled => ipcRenderer.invoke('relay:pin', enabled),
  window: action => ipcRenderer.invoke('relay:window', action),
  onGame: listener => subscribe('relay:game-update', listener),
  onWindow: listener => subscribe('relay:window-state', listener)
});
