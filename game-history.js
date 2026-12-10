const prefix = 'relay:game-history:';
const legacyPrefix = 'relay:history:';
const maxRecords = 500;
const fields = ['credits', 'platinum', 'ducats', 'endo', 'masteryRank', 'masteryExperience'];

export function createGameHistory(storage) {
  let latest = storage.getItem('relay:last-player') || '';

  function read(key) {
    try {
      const rows = JSON.parse(storage.getItem(key));
      return Array.isArray(rows) ? rows.filter(row => Number.isFinite(row?.time) && row.values && typeof row.values === 'object') : [];
    } catch { return []; }
  }

  return {
    get profile() { return latest; },
    list() { return latest ? read(prefix + latest) : []; },
    record(game) {
      if (!game.running || !game.username) return;
      latest = game.username.toLowerCase();
      const key = prefix + latest;
      const migrated = [];
      const keys = [];
      for (let index = 0; index < storage.length; index++) {
        const old = storage.key(index);
        if (!old?.startsWith(legacyPrefix)) continue;
        const separator = old.indexOf(':', legacyPrefix.length);
        if (separator > 0 && old.slice(separator + 1) === latest) {
          keys.push(old);
          migrated.push(...read(old));
        }
      }

      const records = read(key);
      const values = Object.fromEntries(fields.map(field => [field, game.stats?.[field] ?? null]));
      const changed = Object.values(values).some(value => value !== null) &&
        JSON.stringify(records.at(-1)?.values) !== JSON.stringify(values);
      if (keys.length || changed || storage.getItem('relay:last-player') !== latest) {
        try {
          if (keys.length || changed) {
            const combined = [...records, ...migrated].sort((a, b) => a.time - b.time);
            if (changed && JSON.stringify(combined.at(-1)?.values) !== JSON.stringify(values)) combined.push({ time: Date.now(), values });
            const seen = new Set();
            const recent = combined.filter(row => {
              const identity = JSON.stringify(row);
              if (seen.has(identity)) return false;
              seen.add(identity);
              return true;
            }).slice(-maxRecords);
            storage.setItem(key, JSON.stringify(recent));
            keys.forEach(old => storage.removeItem(old));
          }
          storage.setItem('relay:last-player', latest);
        } catch { /* Live data is available without local storage. */ }
      }
    },
    clear() {
      if (!latest) return false;
      storage.removeItem(prefix + latest);
      return true;
    },
  };
}
