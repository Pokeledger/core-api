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

describe('binderDetail cover', () => {
  const entry = (
    id: number,
    cardId: string,
    finish: string,
    cover: boolean,
  ) => ({
    id,
    position: id,
    binderId: 1,
    itemId: id + 10,
    item: {
      id: id + 10,
      userId: 'u',
      cardId,
      finish,
      quantity: 1,
      scanned: false,
      cover,
      photoUpdatedAt: null,
      card: { ...CARD, id: cardId, providerId: cardId },
    },
  });
  const binderOf = (...entries: ReturnType<typeof entry>[]) => ({
    id: 1,
    name: 'B',
    color: null,
    revision: 1,
    cards: entries,
  });
  const covers = (view: ReturnType<typeof binderDetail>) =>
    view.entries.map((e) => [e.possession.id, e.possession.cover]);

  it('exposes the cover chosen for each possession, like the inventory', () => {
    const view = binderDetail(
      binderOf(
        entry(1, 'swsh3-136', 'holo', true),
        entry(2, 'swsh3-201', 'normal', false),
      ) as never,
      'custom',
    );
    expect(covers(view)).toEqual([
      ['11', true],
      ['12', false],
    ]);
  });

  it('marks only the chosen finish when several finishes share the card', () => {
    // A binder holds one entry per card; the inventory keeps one cover per
    // card, so the entry's possession is the chosen finish or not.
    const chosen = binderDetail(
      binderOf(entry(1, 'swsh3-136', 'reverse', true)) as never,
      'number',
    );
    const other = binderDetail(
      binderOf(entry(1, 'swsh3-136', 'normal', false)) as never,
      'number',
    );
    expect(covers(chosen)).toEqual([['11', true]]);
    expect(covers(other)).toEqual([['11', false]]);
  });

  it('keeps cover false for a possession without a chosen cover', () => {
    const view = binderDetail(
      binderOf(entry(1, 'swsh3-136', 'normal', false)) as never,
      'lineage',
    );
    expect(view.entries[0].possession.cover).toBe(false);
  });
});
