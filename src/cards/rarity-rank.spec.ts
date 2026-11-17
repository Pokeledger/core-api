import { rarityRank, UNKNOWN_RARITY_RANK } from './rarity-rank';

describe('rarityRank', () => {
  it('ranks the rarer cards first', () => {
    const rarities = ['Common', 'Rare Holo', 'Rare Secret', 'Uncommon', 'Rare'];
    const sorted = [...rarities].sort((a, b) => rarityRank(a) - rarityRank(b));
    expect(sorted).toEqual([
      'Rare Secret',
      'Rare Holo',
      'Rare',
      'Uncommon',
      'Common',
    ]);
  });

  it('ignores the case and the surrounding spaces', () => {
    expect(rarityRank('  rare holo ')).toBe(rarityRank('Rare Holo'));
  });

  it.each([null, 'None', 'Something new', ''])('puts %j last', (rarity) => {
    expect(rarityRank(rarity)).toBe(UNKNOWN_RARITY_RANK);
  });

  it('ranks every known rarity before the unknown ones', () => {
    expect(rarityRank('Common')).toBeLessThan(UNKNOWN_RARITY_RANK);
  });
});
