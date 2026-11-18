import {
  setProgress,
  toStatistics,
  type RarityRow,
  type SetRow,
} from './statistics-view';

const rarityRow = (overrides: Partial<RarityRow> = {}): RarityRow => ({
  rarity: 'Rare',
  copies: 4n,
  distinct_cards: 1n,
  references: 2n,
  duplicates: 2n,
  ...overrides,
});

const setRow = (overrides: Partial<SetRow> = {}): SetRow => ({
  set_id: 'sv1',
  set_name: 'Scarlet & Violet',
  base_done: 1n,
  base_total: 3n,
  secret_done: 0n,
  secret_total: 0n,
  ...overrides,
});

describe('setProgress (RM-GOL-06, RM-STA-03)', () => {
  it('counts the distinct cards owned out of the cards of the set', () => {
    expect(setProgress(1, 3)).toEqual({
      completed: 1,
      total: 3,
      acquired: 1,
      target: 3,
      missing: 2,
    });
  });

  it('never goes below zero missing', () => {
    expect(setProgress(5, 3).missing).toBe(0);
  });

  it('answers zeros for an empty set, without dividing anything', () => {
    expect(setProgress(0, 0)).toEqual({
      completed: 0,
      total: 0,
      acquired: 0,
      target: 0,
      missing: 0,
    });
  });
});

describe('toStatistics', () => {
  it('answers coherent zeros for an empty collection (RM-STA-04)', () => {
    expect(toStatistics([], [])).toEqual({
      copies: 0,
      distinctCards: 0,
      references: 0,
      duplicates: 0,
      byRarity: [],
      sets: [],
    });
  });

  it('adds the rarities up and turns BigInt into plain numbers', () => {
    const stats = toStatistics(
      [
        rarityRow({ rarity: 'Rare', copies: 4n, distinct_cards: 1n }),
        rarityRow({
          rarity: 'Common',
          copies: 2n,
          distinct_cards: 2n,
          references: 2n,
          duplicates: 0n,
        }),
      ],
      [],
    );

    expect(stats).toMatchObject({
      copies: 6,
      distinctCards: 3,
      references: 4,
      duplicates: 2,
    });
    expect(typeof stats.copies).toBe('number');
  });

  it('sorts the rarities by name, the unknown one last', () => {
    const stats = toStatistics(
      [
        rarityRow({ rarity: null }),
        rarityRow({ rarity: 'Rare Secret' }),
        rarityRow({ rarity: 'Common' }),
        rarityRow({ rarity: 'Rare' }),
      ],
      [],
    );

    expect(stats.byRarity.map((r) => r.rarity)).toEqual([
      'Common',
      'Rare',
      'Rare Secret',
      null,
    ]);
  });

  it('keeps only copies and distinct cards in each rarity', () => {
    const [row] = toStatistics([rarityRow()], []).byRarity;

    expect(row).toEqual({ rarity: 'Rare', copies: 4, distinctCards: 1 });
  });

  it('keeps the secret cards of a set apart, null when the set has none (RM-STA-03)', () => {
    const stats = toStatistics(
      [],
      [
        setRow(),
        setRow({
          set_id: 'swsh3',
          set_name: 'Darkness Ablaze',
          base_done: 1n,
          base_total: 1n,
          secret_done: 1n,
          secret_total: 2n,
        }),
      ],
    );

    expect(stats.sets[0].secret).toBeNull();
    expect(stats.sets[0].base).toEqual(setProgress(1, 3));
    expect(stats.sets[1].secret).toEqual(setProgress(1, 2));
  });
});
