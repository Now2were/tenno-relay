import assert from 'node:assert/strict';
import test from 'node:test';
import { createGameHistory } from '../game-history.js';

function storage() {
  const data = new Map();
  return {
    get length() { return data.size; },
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
    key: index => [...data.keys()][index],
  };
}

test('records without an account and restores the last observed Warframe profile', () => {
  const disk = storage();
  const history = createGameHistory(disk);
  history.record({ running: true, username: 'FirstTenno', stats: { credits: 15 } });
  history.record({ running: true, username: 'FirstTenno', stats: { credits: 15 } });
  assert.deepEqual(history.list().map(row => row.values.credits), [15]);
  history.record({ running: true, username: 'SecondTenno', stats: { credits: 82 } });
  assert.deepEqual(createGameHistory(disk).list().map(row => row.values.credits), [82]);
  history.record({ running: true, username: 'FIRSTTENNO', stats: { credits: 20 } });
  assert.deepEqual(history.list().map(row => row.values.credits), [15, 20]);
});

test('migrates only history matching the nickname received from Warframe', () => {
  const disk = storage();
  disk.setItem('relay:history:legacy-account:firsttenno', JSON.stringify([{ time: 1, values: { credits: 10 } }]));
  disk.setItem('relay:history:legacy-account:secondtenno', JSON.stringify([{ time: 1, values: { credits: 50 } }]));
  const history = createGameHistory(disk);
  assert.equal(history.list().length, 0);
  history.record({ running: true, username: 'FirstTenno', stats: { credits: 20 } });
  assert.deepEqual(history.list().map(row => row.values.credits), [10, 20]);
  assert.equal(disk.getItem('relay:history:legacy-account:firsttenno'), null);
  assert.ok(disk.getItem('relay:history:legacy-account:secondtenno'));
});
