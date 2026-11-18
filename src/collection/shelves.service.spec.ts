import { ShelvesService } from './shelves.service';

const USER_A = '11111111-1111-4111-8111-111111111111';

interface LightCard {
  id: string;
  name: string;
  number: string | null;
  setId: string | null;
  setName: string | null;
  rarity?: string | null;
}

// Les cartes du test : deux extensions, une carte personnelle.
const EEVEE: LightCard = {
  id: 'swsh3-136',
  name: 'Eevee',
  number: '136',
  setId: 'swsh3',
  setName: 'Darkness Ablaze',
};
const VAPOREON: LightCard = {
  id: 'swsh3-30',
  name: 'Vaporeon',
  number: '30',
  setId: 'swsh3',
  setName: 'Darkness Ablaze',
};
const BULBASAUR: LightCard = {
  id: 'sv1-1',
  name: 'Bulbasaur',
  number: '1',
  setId: 'sv1',
  setName: 'Scarlet & Violet',
};
const ABRA: LightCard = {
  id: 'sv1-63',
  name: 'abra',
  number: '63',
  setId: 'sv1',
  setName: 'Scarlet & Violet',
};
const HOMEMADE: LightCard = {
  id: 'local-1',
  name: 'Ma carte',
  number: 'A',
  setId: null,
  setName: null,
};

let nextId = 1;
beforeEach(() => {
  nextId = 1;
});
function light(
  card: LightCard,
  finish: 'normal' | 'holo' | 'reverse',
  quantity: number,
) {
  return {
    id: nextId++,
    cardId: card.id,
    finish,
    quantity,
    card: {
      id: card.id,
      name: card.name,
      collectionNumber: card.number,
      rarity: card.rarity ?? 'Rare',
      setId: card.setId,
      set: card.setName ? { name: card.setName } : null,
    },
  };
}

// Ce que la base rend pour la page chargée en entier (carte + extension).
function full(row: ReturnType<typeof light>) {
  return {
    id: row.id,
    userId: USER_A,
    cardId: row.card.id,
    finish: row.finish,
    quantity: row.quantity,
    scanned: false,
    card: {
      id: row.card.id,
      providerId: row.card.id,
      ownerId: row.card.setId ? null : USER_A,
      setId: row.card.setId,
      set: row.card.set ? { name: row.card.set.name, total: 200 } : null,
      name: row.card.name,
      collectionNumber: row.card.collectionNumber,
      pokedexNumbers: [],
      rarity: row.card.rarity,
      supertype: 'Pokémon',
      types: [],
      subtypes: [],
      evolvesFrom: null,
      imageSmall: null,
      imageLarge: null,
      isSecret: false,
      hasNormal: null,
      hasHolo: null,
      hasReverse: null,
      status: 'active',
    },
  };
}

function setup(rows: ReturnType<typeof light>[]) {
  const prisma = {
    item: {
      findMany: jest
        .fn()
        .mockImplementation((args: { where: { id?: { in: number[] } } }) => {
          const ids = args.where.id?.in;
          return Promise.resolve(
            ids ? rows.filter((row) => ids.includes(row.id)).map(full) : rows,
          );
        }),
    },
  };
  return { prisma, service: new ShelvesService(prisma as never) };
}

const everything = { page: 1, pageSize: 10, sort: 'name' } as const;

describe('ShelvesService.summary (GET /collection/summary)', () => {
  it('answers zeros for an empty collection', async () => {
    const { service } = setup([]);

    await expect(service.summary(USER_A, {})).resolves.toEqual({
      copies: 0,
      distinctCards: 0,
      duplicates: 0,
    });
  });

  it('counts copies, distinct cards and duplicates per card AND finish (Q7)', async () => {
    // 3 holo + 2 reverse d'une carte = 5 exemplaires, 1 carte, 2 + 1 = 3 doubles ;
    // 1 normale + 1 holo d'une autre = 2 exemplaires, 1 carte, aucun double.
    const { service } = setup([
      light(EEVEE, 'holo', 3),
      light(EEVEE, 'reverse', 2),
      light(BULBASAUR, 'normal', 1),
      light(BULBASAUR, 'holo', 1),
    ]);

    await expect(service.summary(USER_A, {})).resolves.toEqual({
      copies: 7,
      distinctCards: 2,
      duplicates: 3,
    });
  });

  it('counts the whole filtered collection, not a page', async () => {
    const many = Array.from({ length: 500 }, (_, index) =>
      light({ ...EEVEE, id: `swsh3-${index}` }, 'normal', 2),
    );
    const { service } = setup(many);

    await expect(service.summary(USER_A, {})).resolves.toEqual({
      copies: 1000,
      distinctCards: 500,
      duplicates: 500,
    });
  });

  it('adds up copies beyond a 32 bit integer (Long on the Android side)', async () => {
    const { service } = setup([
      light(EEVEE, 'normal', 2_147_483_647),
      light(EEVEE, 'holo', 2_147_483_647),
    ]);

    const result = await service.summary(USER_A, {});

    expect(result.copies).toBe(4_294_967_294);
    expect(result.duplicates).toBe(4_294_967_292);
  });

  it('only reads the possessions of the session user, with the same filters as the list', async () => {
    const { prisma, service } = setup([]);

    await service.summary(USER_A, {
      minQuantity: 2,
      finish: 'holo',
      rarity: 'Rare',
    });

    expect(prisma.item.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: USER_A,
          finish: 'holo',
          quantity: { gte: 2 },
          card: { rarity: { equals: 'Rare', mode: 'insensitive' } },
        },
      }),
    );
  });
});

describe('ShelvesService.listSets (GET /collection/sets)', () => {
  it('answers an empty collection with 200 and no shelf', async () => {
    const { service } = setup([]);

    await expect(service.listSets(USER_A, everything)).resolves.toEqual({
      items: [],
      page: 1,
      pageSize: 10,
      total: 0,
    });
  });

  it('makes one shelf per extension, by name without case, personal cards last', async () => {
    const { service } = setup([
      light(HOMEMADE, 'normal', 1),
      light(EEVEE, 'holo', 1),
      light(BULBASAUR, 'normal', 1),
    ]);

    const page = await service.listSets(USER_A, everything);

    expect(page.items.map((shelf) => shelf.setName)).toEqual([
      'Darkness Ablaze',
      'Scarlet & Violet',
      undefined,
    ]);
    expect(page.total).toBe(3);
  });

  it('leaves setId and setName out for the personal cards (absent, not null)', async () => {
    const { service } = setup([light(HOMEMADE, 'normal', 2)]);

    const [shelf] = (await service.listSets(USER_A, everything)).items;

    expect(shelf).not.toHaveProperty('setId');
    expect(shelf).not.toHaveProperty('setName');
    expect(shelf.cardCount).toBe(1);
  });

  it('counts cards, not possessions, in cardCount', async () => {
    const { service } = setup([
      light(EEVEE, 'normal', 1),
      light(EEVEE, 'holo', 4),
      light(VAPOREON, 'normal', 1),
    ]);

    const [shelf] = (await service.listSets(USER_A, everything)).items;

    expect(shelf).toMatchObject({
      setId: 'swsh3',
      setName: 'Darkness Ablaze',
      cardCount: 2,
    });
  });

  it('shows the possessions of the first cards by collection number, finishes together', async () => {
    const { service } = setup([
      light(EEVEE, 'reverse', 1),
      light(VAPOREON, 'normal', 1),
      light(EEVEE, 'normal', 2),
    ]);

    const [shelf] = (await service.listSets(USER_A, everything)).items;

    expect(
      shelf.items.map((item) => [item.card.name, item.finish, item.quantity]),
    ).toEqual([
      ['Vaporeon', 'normal', 1], // 30 avant 136 (valeur numérique)
      ['Eevee', 'normal', 2],
      ['Eevee', 'reverse', 1],
    ]);
  });

  it('answers each possession as the list does: duplicates by finish, card shape', async () => {
    const { service } = setup([light(EEVEE, 'holo', 3)]);

    const [shelf] = (await service.listSets(USER_A, everything)).items;

    expect(shelf.items[0]).toMatchObject({
      finish: 'holo',
      quantity: 3,
      duplicates: 2,
      card: { id: 'swsh3-136', name: 'Eevee', setName: 'Darkness Ablaze' },
    });
  });

  it('keeps the first 10 cards of a shelf, and cardCount tells there are more', async () => {
    const twelve = Array.from({ length: 12 }, (_, index) =>
      light(
        { ...EEVEE, id: `swsh3-${index + 1}`, number: String(index + 1) },
        'normal',
        1,
      ),
    );
    const { service } = setup(twelve);

    const [shelf] = (await service.listSets(USER_A, everything)).items;

    expect(shelf.cardCount).toBe(12);
    expect(shelf.items).toHaveLength(10);
    expect(shelf.items.at(-1)?.card.id).toBe('swsh3-10');
  });

  it('orders by most cards first with sort=cards, then by name', async () => {
    const { service } = setup([
      light(BULBASAUR, 'normal', 1),
      light(ABRA, 'normal', 1),
      light(EEVEE, 'normal', 1),
    ]);

    const page = await service.listSets(USER_A, {
      ...everything,
      sort: 'cards',
    });

    expect(page.items.map((shelf) => shelf.setName)).toEqual([
      'Scarlet & Violet', // 2 cartes
      'Darkness Ablaze', // 1 carte
    ]);
  });

  it('orders by fewest cards first with sort=cards_asc, ties by name', async () => {
    const { service } = setup([
      light(BULBASAUR, 'normal', 1),
      light(ABRA, 'normal', 1),
      light(EEVEE, 'normal', 1),
      light(HOMEMADE, 'normal', 1),
    ]);

    const page = await service.listSets(USER_A, {
      ...everything,
      sort: 'cards_asc',
    });

    expect(page.items.map((shelf) => shelf.setName)).toEqual([
      'Darkness Ablaze', // 1 carte
      undefined, // 1 carte, personnelles toujours après à égalité
      'Scarlet & Violet', // 2 cartes
    ]);
  });

  it('paginates by extension and totals every extension', async () => {
    const { prisma, service } = setup([
      light(EEVEE, 'normal', 1),
      light(BULBASAUR, 'normal', 1),
      light(HOMEMADE, 'normal', 1),
    ]);

    const second = await service.listSets(USER_A, {
      page: 2,
      pageSize: 1,
      sort: 'name',
    });

    expect(second.total).toBe(3);
    expect(second.page).toBe(2);
    expect(second.pageSize).toBe(1);
    expect(second.items.map((shelf) => shelf.setName)).toEqual([
      'Scarlet & Violet',
    ]);
    // Seules les cartes de la page sont chargées en entier.
    const fullLoad = prisma.item.findMany.mock.calls.find(
      ([args]) => args.where.id,
    );
    expect(fullLoad?.[0].where.id.in).toEqual([2]);
  });

  it('answers an empty page beyond the last extension, with the true total', async () => {
    const { prisma, service } = setup([light(EEVEE, 'normal', 1)]);

    const page = await service.listSets(USER_A, {
      page: 5,
      pageSize: 10,
      sort: 'name',
    });

    expect(page).toEqual({ items: [], page: 5, pageSize: 10, total: 1 });
    expect(prisma.item.findMany).toHaveBeenCalledTimes(1);
  });

  it('only reads the possessions of the session user, filtered like the list', async () => {
    const { prisma, service } = setup([]);

    await service.listSets(USER_A, {
      ...everything,
      minQuantity: 2,
      name: 'eevee',
    });

    expect(prisma.item.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: USER_A,
          quantity: { gte: 2 },
          card: { name: { contains: 'eevee', mode: 'insensitive' } },
        },
      }),
    );
  });
});
