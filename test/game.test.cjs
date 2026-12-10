const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { createGameMonitor, normalizeInventory } = require('../game.cjs');

const sanitizedInventory = {
  RegularCredits: 128,
  PremiumCredits: 5,
  FusionPoints: 22,
  Suits: [{ ItemType: '/Lotus/Powersuits/Example', Rank: 30, MaxRank: 30 }],
  MiscItems: [
    { ItemType: 'Lotus/Types/Resources/Ferrite', ItemCount: 9 },
    { ItemType: '/Lotus/Types/Resources/Ferrite', ItemCount: 11 },
    { ItemType: '/Lotus/Types/Game/Projections/Example', ItemCount: 3 },
  ],
};

test('normalizes a sanitized GEP inventory snapshot and recognizes explicit rank caps', () => {
  const parsed = normalizeInventory({ InventoryJson: JSON.stringify(sanitizedInventory) });
  const ferrite = parsed.inventory.find(item => item.name === 'Ferrite');
  const suit = parsed.inventory.find(item => item.collection === 'Suits');
  assert.equal(parsed.stats.platinum, 5);
  assert.equal(parsed.stats.endo, 22);
  assert.equal(parsed.stats.ducats, null);
  assert.equal(ferrite.quantity, 20);
  assert.equal(suit.mastered, true);
  assert.equal(parsed.inventory.filter(item => item.category === 'Реликвии').length, 1);
  assert.equal(normalizeInventory('{}'), null);
});

test('selects Warframe events and clears personal data on profile change or exit', () => {
  const gep = Object.assign(new EventEmitter(), {
    setRequiredFeatures: async (id, features) => {
      assert.equal(id, 8954);
      assert.deepEqual(features, ['game_info', 'match_info']);
    },
    getInfo: async () => ({ info: {} }),
  });
  const packages = Object.assign(new EventEmitter(), { gep });
  const monitor = createGameMonitor({ overwolf: { packages } });
  let enabled = false;
  monitor.start();
  try {
    gep.emit('game-detected', { enable() { enabled = true; } }, 8954);
    assert.equal(enabled, true);
    assert.equal(monitor.getSnapshot().status, 'syncing');
    gep.emit('new-info-update', {}, 20, { info: { game_info: { username: 'Unrelated' } } });
    assert.equal(monitor.getSnapshot().username, null);
    gep.emit('new-info-update', {}, 8954, { info: { game_info: { username: 'TestTenno' } } });
    assert.equal(monitor.getSnapshot().username, 'TestTenno');
    assert.equal(monitor.getSnapshot().status, 'connected');
    gep.emit('new-info-update', {}, 8954, { info: { match_info: { inventory: JSON.stringify(sanitizedInventory) } } });
    assert.equal(monitor.getSnapshot().stats.credits, 128);
    gep.emit('new-info-update', {}, 8954, { info: { game_info: { username: 'OtherTenno' } } });
    assert.equal(monitor.getSnapshot().username, 'OtherTenno');
    assert.equal(monitor.getSnapshot().inventory.length, 0);
    assert.equal(monitor.getSnapshot().stats.credits, null);
    gep.emit('new-info-update', {}, 8954, { info: { game_info: { username: null } } });
    assert.equal(monitor.getSnapshot().status, 'syncing');
    assert.equal(monitor.getSnapshot().username, null);
    gep.emit('game-exit', {}, 8954);
    assert.equal(monitor.getSnapshot().running, false);
    assert.equal(monitor.getSnapshot().status, 'waiting');
  } finally {
    monitor.stop();
  }
  assert.equal(gep.listenerCount('new-info-update'), 0);
});

test('reports the process without inventing personal data when GEP is missing', async () => {
  let running = true;
  const monitor = createGameMonitor({}, () => {}, async () => running);
  monitor.start();
  try {
    await monitor.refresh();
    assert.equal(monitor.getSnapshot().status, 'process-only');
    assert.equal(monitor.getSnapshot().username, null);
    assert.deepEqual(monitor.getSnapshot().inventory, []);
    running = false;
    await monitor.refresh();
    assert.equal(monitor.getSnapshot().status, 'waiting');
  } finally { monitor.stop(); }
});
