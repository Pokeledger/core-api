import {
  availableFinishesOf,
  toCardView,
  toCatalogCardView,
  type CardRow,
} from './card-view';

const row = (overrides: Partial<CardRow> = {}): CardRow =>
  ({
    id: 'swsh3-136',
    providerId: 'swsh3-136',
    ownerId: null,
    setId: 'swsh3',
    set: { name: 'Darkness Ablaze', total: 189 },
    name: 'Eevee',
    collectionNumber: '136',
    pokedexNumbers: [133],
    rarity: 'Rare',
    supertype: 'Pokémon',
    types: ['Colorless'],
    subtypes: [],
    evolvesFrom: null,
    imageSmall: 'https://cdn.example/small.png',
    imageLarge: 'https://cdn.example/large.png',
    isSecret: false,
    hasNormal: true,
    hasHolo: true,
    hasReverse: null,
    status: 'active',
    updatedAt: new Date('2026-11-04T10:00:00Z'),
    ...overrides,
  }) as CardRow;

describe('toCardView', () => {
  it('uses the names of the Android contract', () => {
    expect(toCardView(row())).toEqual({
      id: 'swsh3-136',
      name: 'Eevee',
      setId: 'swsh3',
      setName: 'Darkness Ablaze',
      number: '136',
      printedTotal: null,
      rarity: 'Rare',
      supertype: 'Pokémon',
      types: ['Colorless'],
      nationalPokedexNumbers: [133],
      imageSmall: 'https://cdn.example/small.png',
      evolvesFrom: null,
      availableFinishes: ['normal', 'holo', 'reverse'],
      isLocal: false,
    });
  });

  it('leaves out the columns the app does not read', () => {
    const view = toCardView(row());
    for (const column of [
      'collectionNumber',
      'pokedexNumbers',
      'providerId',
      'ownerId',
      'imageLarge',
      'isSecret',
      'status',
    ]) {
      expect(view).not.toHaveProperty(column);
    }
  });

  it('does not expose the supplier general total as printedTotal', () => {
    expect(toCardView(row({ set: { name: 'Darkness Ablaze', total: 189 } } as Partial<CardRow>))).toMatchObject({
      setName: 'Darkness Ablaze',
      printedTotal: null,
    });
  });

  it('marks a personal card: no set, owned by an account', () => {
    expect(
      toCardView(row({ ownerId: 'user-a', setId: null, set: null })),
    ).toMatchObject({
      isLocal: true,
      setId: null,
      setName: null,
      printedTotal: null,
    });
  });
});

describe('toCatalogCardView', () => {
  it.each([true, false, null])(
    'adds isSecret=%s to the card, the other fields unchanged',
    (isSecret) => {
      expect(toCatalogCardView(row({ isSecret }))).toEqual({
        ...toCardView(row({ isSecret })),
        isSecret,
      });
    },
  );
});

describe('availableFinishesOf', () => {
  it.each([
    [{ hasNormal: true, hasHolo: true, hasReverse: true }],
    [{ hasNormal: null, hasHolo: null, hasReverse: null }],
  ])('offers the three finishes: %j', (flags) => {
    expect(availableFinishesOf(flags)).toEqual(['normal', 'holo', 'reverse']);
  });

  it('removes only an explicit false', () => {
    expect(
      availableFinishesOf({
        hasNormal: false,
        hasHolo: true,
        hasReverse: null,
      }),
    ).toEqual(['holo', 'reverse']);
    expect(
      availableFinishesOf({
        hasNormal: false,
        hasHolo: false,
        hasReverse: false,
      }),
    ).toEqual([]);
  });
});
