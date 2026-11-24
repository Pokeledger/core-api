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

describe('binderDetail lineage sort', () => {
  const card = (
    id: string,
    name: string,
    collectionNumber: string,
    supertype = 'Pokémon',
  ) => ({ ...CARD, id, providerId: id, name, collectionNumber, supertype });
  const entry = (id: number, c: ReturnType<typeof card>) => ({
    id,
    position: id,
    binderId: 1,
    itemId: id + 10,
    item: {
      id: id + 10,
      userId: 'u',
      cardId: c.id,
      finish: 'normal',
      quantity: 1,
      scanned: false,
      cover: false,
      photoUpdatedAt: null,
      card: c,
    },
  });
  const binderOf = (...cards: ReturnType<typeof card>[]) => ({
    id: 1,
    name: 'B',
    color: null,
    revision: 1,
    cards: cards.map((c, i) => entry(i + 1, c)),
  });
  // Rows as Core reads them: distinct (name, evolvesFrom), Pokémon only.
  const CATALOG = [
    { name: 'Eevee VMAX', evolvesFrom: 'Eevee V' },
    { name: 'Vaporeon', evolvesFrom: 'Eevee' },
    { name: 'Ivysaur', evolvesFrom: 'Bulbasaur' },
  ];
  const names = (view: ReturnType<typeof binderDetail>) =>
    view.entries.map((e) => e.possession.card.name);

  it('keeps Eevee V and Eevee VMAX in the Eevee lineage (no self edge)', () => {
    const view = binderDetail(
      binderOf(
        card('a-1', 'Eevee VMAX', '65'),
        card('a-2', 'Unknownmon', '1'),
        card('a-3', 'Vaporeon', '30'),
        card('a-4', 'Eevee V', '64'),
        card('a-5', 'Ivysaur', '2'),
        card('a-6', 'Bulbasaur', '3'),
      ) as never,
      'lineage',
      CATALOG,
    );
    expect(names(view)).toEqual([
      'Bulbasaur',
      'Ivysaur',
      'Eevee V',
      'Eevee VMAX',
      'Vaporeon',
      'Unknownmon',
    ]);
    expect(view.coverage).toEqual({ known: 5, total: 6 });
  });

  it('knows Eevee V and VMAX even when the self edge is the only catalog row', () => {
    const view = binderDetail(
      binderOf(
        card('b-1', 'Eevee VMAX', '65'),
        card('b-2', 'Eevee V', '64'),
      ) as never,
      'lineage',
      [{ name: 'Eevee VMAX', evolvesFrom: 'Eevee V' }],
    );
    expect(names(view)).toEqual(['Eevee V', 'Eevee VMAX']);
    expect(view.coverage).toEqual({ known: 2, total: 2 });
  });

  it('still treats a cycle between distinct species as unknown', () => {
    const view = binderDetail(
      binderOf(card('c-1', 'Alpha', '1'), card('c-2', 'Beta', '2')) as never,
      'lineage',
      [
        { name: 'Alpha', evolvesFrom: 'Beta' },
        { name: 'Beta', evolvesFrom: 'Alpha' },
      ],
    );
    expect(view.coverage).toEqual({ known: 0, total: 2 });
  });

  it('puts trainers and Pokémon without lineage after known lineages', () => {
    const view = binderDetail(
      binderOf(
        card('d-1', 'Professor Research', '1', 'Trainer'),
        card('d-2', 'Ditto', '2'),
        card('d-3', 'Eevee', '3'),
      ) as never,
      'lineage',
      CATALOG,
    );
    expect(names(view)).toEqual(['Eevee', 'Professor Research', 'Ditto']);
    expect(view.coverage).toEqual({ known: 1, total: 3 });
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
