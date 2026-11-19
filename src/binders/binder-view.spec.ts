import { binderDetail } from './binder-view';

const CARD = {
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
  imageSmall: null,
  imageLarge: null,
  isSecret: false,
  hasNormal: null,
  hasHolo: null,
  hasReverse: null,
  status: 'active',
  updatedAt: new Date('2026-11-04T10:00:00Z'),
};

describe('binderDetail photoUrl', () => {
  const photoDate = new Date('2026-11-19T12:00:00.000Z');
  const saved = process.env.CORE_PUBLIC_URL;
  beforeAll(() => {
    process.env.CORE_PUBLIC_URL = 'https://core.example.test';
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.CORE_PUBLIC_URL;
    else process.env.CORE_PUBLIC_URL = saved;
  });

  it('gives the same photoUrl as the inventory, and null without a photo', () => {
    const entry = (id: number, photoUpdatedAt: Date | null) => ({
      id,
      position: id,
      binderId: 1,
      itemId: id + 10,
      item: {
        id: id + 10,
        userId: 'u',
        cardId: CARD.id,
        finish: 'holo',
        quantity: 2,
        scanned: false,
        cover: false,
        photoUpdatedAt,
        card: CARD,
      },
    });
    const binder = {
      id: 1,
      name: 'B',
      color: null,
      revision: 1,
      cards: [entry(1, photoDate), entry(2, null)],
    };
    const view = binderDetail(binder as never, 'custom');
    expect(view.entries.map((e) => e.possession.photoUrl)).toEqual([
      `https://core.example.test/collection/items/11/photo?v=${photoDate.getTime()}`,
      null,
    ]);
  });
});
