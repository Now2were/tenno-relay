const limit = 6;

function normalizeMissionDrops(data) {
  if (!data?.missionRewards || typeof data.missionRewards !== 'object') {
    throw new Error('В источнике отсутствует таблица наград миссий');
  }
  return Object.entries(data.missionRewards).flatMap(([planet, locations]) =>
    Object.entries(locations ?? {}).flatMap(([node, mission]) => {
      const groups = Array.isArray(mission?.rewards) ? [['—', mission.rewards]] : Object.entries(mission?.rewards ?? {});
      return groups.flatMap(([rotation, rewards]) => Array.isArray(rewards) ? rewards
        .filter(reward => typeof reward?.itemName === 'string' && Number.isFinite(reward.chance) && reward.chance > 0 && reward.chance <= 100)
        .map(reward => ({ planet, node, mission: mission.gameMode, rotation, name: reward.itemName, chance: reward.chance })) : []);
    })
  );
}

function fold(name) {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

function matchGoals(names, query) {
  const term = fold(query);
  if (term.length < 2) return [];
  return names.filter(name => fold(name).includes(term)).sort((a, b) => {
    const prefix = Number(fold(b).startsWith(term)) - Number(fold(a).startsWith(term));
    return prefix || a.localeCompare(b);
  }).slice(0, 15);
}

function buildLootPlan(rows, targets) {
  const names = [...new Set(targets.map(fold).filter(Boolean))].slice(0, limit);
  const goalBits = new Map(names.map((name, index) => [name, 1 << index]));
  const byTable = new Map();
  for (const { planet, node, mission, rotation, name, chance } of rows) {
    const bit = goalBits.get(fold(name));
    if (!bit) continue;
    const key = JSON.stringify([planet, node, mission, rotation]);
    if (!byTable.has(key)) byTable.set(key, { planet, node, mission, rotation, rewards: new Map(), mask: 0 });
    const table = byTable.get(key);
    table.mask |= bit;
    const previous = table.rewards.get(bit);
    if (!previous || chance > previous.chance) table.rewards.set(bit, { name, chance });
  }

  const tables = [...byTable.values()];
  const covered = tables.reduce((mask, table) => mask | table.mask, 0);
  if (!covered) return { steps: [], covered: [], unavailable: names };
  const winners = new Map([[0, { tables: [], score: 0 }]]);
  for (let mask = 0; mask <= covered; mask++) {
    const current = winners.get(mask);
    if (!current) continue;
    for (const table of tables) {
      const next = mask | table.mask;
      if (next === mask) continue;
      const newScore = current.score + [...table.rewards].reduce((score, [bit, reward]) =>
        score + ((mask & bit) ? 0 : reward.chance), 0);
      const previous = winners.get(next);
      const nextLength = current.tables.length + 1;
      if (!previous || nextLength < previous.tables.length || (nextLength === previous.tables.length && newScore > previous.score)) {
        winners.set(next, { tables: [...current.tables, table], score: newScore });
      }
    }
  }

  return {
    steps: winners.get(covered).tables.map(({ mask, rewards, ...table }) => ({ ...table, rewards: [...rewards.values()] })),
    covered: names.filter((_, index) => covered & (1 << index)),
    unavailable: names.filter((_, index) => !(covered & (1 << index))),
  };
}

let snapshot;
function getSnapshot() {
  if (!snapshot) snapshot = normalizeMissionDrops(require('./assets/mission-drops.json'));
  return snapshot;
}

module.exports = {
  normalizeMissionDrops,
  buildLootPlan,
  getLootGoals: query => matchGoals([...new Set(getSnapshot().map(row => row.name))], query),
  getLootRoute: targets => buildLootPlan(getSnapshot(), targets),
};
