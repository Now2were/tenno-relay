const assert = require('node:assert/strict');
const test = require('node:test');
const { buildLootPlan, getLootGoals, getLootRoute } = require('../loot-plan.cjs');

test('minimizes different reward tables even when a wider first choice would need extra stops', () => {
  const rows = [
    ['Wide', ['A', 'B', 'C', 'D']],
    ['First', ['A', 'B', 'E']],
    ['Second', ['C', 'D', 'F']],
  ].flatMap(([node, names]) => names.map(name => ({
    node, planet: 'Earth', mission: 'Survival', rotation: 'A', name, chance: 5,
  })));
  const result = buildLootPlan(rows, ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.deepEqual(result.unavailable, []);
  assert.equal(result.covered.length, 6);
  assert.deepEqual(result.steps.map(step => step.node).sort(), ['First', 'Second']);
});

test('ranks equal-length routes by their source chances and keeps rotations separate', () => {
  const at = (name, rotation, chance) => ({ node: 'Node', planet: 'Earth', mission: 'Survival', rotation, name, chance });
  const result = buildLootPlan([
    at('First goal', 'A', 5), at('First goal', 'B', 10), at('Second goal', 'B', 12), at('Second goal', 'C', 99),
    at('First goal', 'D', 3), at('Second goal', 'D', 3),
  ], [' first goal ', 'SECOND GOAL', 'First Goal', 'Unknown']);
  assert.deepEqual(result.unavailable, ['unknown']);
  assert.equal(result.steps.length, 1);
  assert.equal(result.steps[0].rotation, 'B');
  assert.deepEqual(result.steps[0].rewards.map(reward => reward.chance), [10, 12]);
});

test('the bundled snapshot supports suggestions and a usable multi-goal route', () => {
  assert.ok(getLootGoals('steel fib').includes('Steel Fiber'));
  const result = getLootRoute(['Steel Fiber', 'Serration']);
  assert.equal(result.covered.length, 2);
  assert.ok(result.steps.every(step => step.rewards.length > 0));
});
