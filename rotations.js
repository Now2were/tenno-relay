// Mission reward sequence reference: https://wiki.warframe.com/w/Mission_Rewards
export const rotationGuide = [
  { id: 'standard', label: 'Обычная бесконечная миссия' },
  { id: 'arbitration', label: 'Арбитраж' },
  { id: 'disruption', label: 'Сбой' }
];

const disruption = ['AAAB', 'AABB', 'ABBC', 'BBCC'];

export function rewardRotation(mode, reward, conduits) {
  if (!Number.isInteger(reward) || reward < 1 || reward > 999) return null;
  if (mode === 'disruption') return disruption[Math.min(reward, 4) - 1][conduits - 1] ?? null;
  if (mode === 'arbitration') return 'AABB'[reward - 1] ?? 'C';
  return 'AABC'[(reward - 1) % 4];
}
