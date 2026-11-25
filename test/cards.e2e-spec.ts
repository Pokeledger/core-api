import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import {
  MOCK_TOKEN_USER_A,
  MOCK_TOKEN_USER_B,
  MOCK_USER_A_ID,
  MOCK_USER_B_ID,
} from '../src/auth-guard/mock-session.lookup';
import { PrismaService } from '../src/prisma/prisma.service';
import { CatalogVerifier } from '../src/collection/catalog-verifier';
import {
  CATALOG_QUEUE_EVENTS_TOKEN,
  CATALOG_QUEUE_TOKEN,
} from '../src/catalog/catalog-queue.service';

const asA = { Authorization: `Bearer ${MOCK_TOKEN_USER_A}` };
const asB = { Authorization: `Bearer ${MOCK_TOKEN_USER_B}` };
const visibility = (userId: string) => [{ ownerId: null }, { ownerId: userId }];
const WITH_SET = { set: { select: { name: true, total: true } } };
const LIST = '/catalog/cards';
const SETS = '/sets';
const card = {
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
  hasNormal: true,
  hasHolo: true,
  hasReverse: null,
  status: 'active',
  updatedAt: new Date('2026-11-04T10:00:00.000Z'),
};
// La carte telle que l'application Android la lit (docs/api/inventory.md).
const cardView = {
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
  imageSmall: null,
  evolvesFrom: null,
  availableFinishes: ['normal', 'holo', 'reverse'],
  isLocal: false,
  isSecret: false,
};
// Premiere lecture de la liste : colonnes d'ordre seulement ; la page est relue ensuite.
const listArgs = (where: unknown) => ({
  where,
  select: {
    id: true,
    name: true,
    setId: true,
    collectionNumber: true,
    types: true,
  },
});
const pageArgs = (ids: string[]) => ({
  where: { id: { in: ids } },
  include: WITH_SET,
});

describe('Cards routes (e2e)', () => {
  let app: INestApplication<App>;
  const findMany = jest.fn();
  const findUnique = jest.fn();
  const queryRaw = jest.fn();
  const setFindMany = jest.fn();
  const groupRarities = jest.fn();
  const verifyCardByCriteria = jest.fn();

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({
        card: { findMany, findUnique, groupBy: groupRarities },
        $queryRaw: queryRaw,
        catalogSet: { findMany: setFindMany },
        $transaction: (operations: Promise<unknown>[]) =>
          Promise.all(operations),
      })
      .overrideProvider(CatalogVerifier)
      .useValue({ verifyCardByCriteria })
      .overrideProvider(CATALOG_QUEUE_TOKEN)
      .useValue(null)
      .overrideProvider(CATALOG_QUEUE_EVENTS_TOKEN)
      .useValue(null)
      .compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    groupRarities.mockReset();
    verifyCardByCriteria.mockReset().mockResolvedValue({ status: 'absent' });
    findMany.mockReset().mockResolvedValue([card]);
    findUnique.mockReset().mockResolvedValue(card);
    queryRaw.mockReset().mockResolvedValue([{ ids: [card.id], total: 1n }]);
    setFindMany.mockReset().mockResolvedValue([]);
  });

  it.each([LIST, `${LIST}/swsh3-136`])(
    'requires a valid session for %s before querying',
    async (path) => {
      for (const authorization of [
        undefined,
        'Bearer not-a-known-token-0000',
        'Basic invalid',
      ]) {
        const req = request(app.getHttpServer()).get(path);
        if (authorization) req.set('Authorization', authorization);
        await req.expect(401).expect(({ body }) => {
          expect(body.code).toBe('UNAUTHORIZED');
        });
      }
      expect(findMany).not.toHaveBeenCalled();
      expect(findUnique).not.toHaveBeenCalled();
    },
  );

  it('requires a valid session for scan search', async () => {
    await request(app.getHttpServer())
      .get(`${LIST}/match`)
      .query({ name: 'Eevee', pokedexNumber: 133 })
      .expect(401);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('requires a session to list catalog rarities', async () => {
    await request(app.getHttpServer()).get('/catalog/rarities').expect(401);
    expect(groupRarities).not.toHaveBeenCalled();
  });

  it('returns distinct rarity names ordered by rank, retaining unknown names', async () => {
    groupRarities.mockResolvedValue([
      { rarity: '' },
      { rarity: 'Common' },
      { rarity: 'Rare' },
      { rarity: 'Rare Holo' },
      { rarity: 'rare' },
      { rarity: 'Zeta' },
    ]);
    await request(app.getHttpServer())
      .get('/catalog/rarities')
      .set(asA)
      .expect(200, {
        items: [
          { name: 'Rare Holo', rank: 19 },
          { name: 'Rare', rank: 20 },
          { name: 'Common', rank: 23 },
          { name: 'Zeta', rank: 24 },
        ],
      });
    expect(groupRarities).toHaveBeenCalledWith({
      by: ['rarity'],
      where: { ownerId: null, status: 'active', rarity: { not: null } },
      orderBy: { rarity: 'asc' },
    });
  });

  it('requires a valid session for the sets list', async () => {
    for (const authorization of [
      undefined,
      'Bearer invalid-token',
      'Basic invalid',
    ]) {
      const req = request(app.getHttpServer()).get(SETS);
      if (authorization) req.set('Authorization', authorization);
      await req.expect(401).expect(({ body }) => {
        expect(body.code).toBe('UNAUTHORIZED');
      });
    }
    expect(setFindMany).not.toHaveBeenCalled();
  });

  it('lists catalog sets in Android shape, including sets without cards', async () => {
    setFindMany.mockResolvedValue([
      {
        id: 'sv3pt5',
        name: '151',
        total: 165,
        releaseDate: new Date('2023-09-22T00:00:00Z'),
      },
      { id: 'empty', name: 'A New Set', total: 20, releaseDate: null },
      {
        id: 'lower',
        name: 'a new set',
        total: 21,
        releaseDate: new Date('2020-01-01T00:00:00Z'),
      },
    ]);
    await request(app.getHttpServer())
      .get(SETS)
      .query({ sort: 'name_asc' })
      .set(asA)
      .expect(200)
      .expect({
        items: [
          {
            id: 'sv3pt5',
            name: '151',
            printedTotal: null,
            total: 165,
            releaseDate: '2023-09-22',
            supported: true,
          },
          {
            id: 'empty',
            name: 'A New Set',
            printedTotal: null,
            total: 20,
            releaseDate: null,
            supported: true,
          },
          {
            id: 'lower',
            name: 'a new set',
            printedTotal: null,
            total: 21,
            releaseDate: '2020-01-01',
            supported: true,
          },
        ],
      });
    expect(setFindMany).toHaveBeenCalledWith({
      where: {},
      select: { id: true, name: true, total: true, releaseDate: true },
    });
  });

  it('sorts the sets by most recent release date by default, unknown dates last', async () => {
    setFindMany.mockResolvedValue([
      { id: 'none', name: 'Aaa', total: 1, releaseDate: null },
      {
        id: 'old',
        name: 'Old',
        total: 1,
        releaseDate: new Date('2001-01-01T00:00:00Z'),
      },
      {
        id: 'new',
        name: 'New',
        total: 1,
        releaseDate: new Date('2024-01-01T00:00:00Z'),
      },
    ]);
    const { body } = await request(app.getHttpServer())
      .get(SETS)
      .set(asA)
      .expect(200);
    expect(body.items.map((s: { id: string }) => s.id)).toEqual([
      'new',
      'old',
      'none',
    ]);
  });

  it('filters the sets by name without regard to case', async () => {
    await request(app.getHttpServer())
      .get(SETS)
      .query({ name: ' Scar ' })
      .set(asA)
      .expect(200);
    expect(setFindMany).toHaveBeenCalledWith({
      where: { name: { contains: 'Scar', mode: 'insensitive' } },
      select: { id: true, name: true, total: true, releaseDate: true },
    });
  });

  it.each([
    { sort: 'cards' },
    { sort: '' },
    { name: '' },
    { page: '1' },
    { unknown: 'x' },
  ])(
    'refuses the invalid sets query %j with 400 VALIDATION_FAILED',
    async (query) => {
      await request(app.getHttpServer())
        .get(SETS)
        .query(query)
        .set(asA)
        .expect(400)
        .expect(({ body }) => {
          expect(body.code).toBe('VALIDATION_FAILED');
        });
      expect(setFindMany).not.toHaveBeenCalled();
    },
  );

  it('returns an empty set list when the catalog is empty', async () => {
    await request(app.getHttpServer())
      .get(SETS)
      .set(asA)
      .expect(200)
      .expect({ items: [] });
  });

  it('uses a returned set ID with the catalog card filter', async () => {
    setFindMany.mockResolvedValue([
      { id: 'sv3pt5', name: '151', total: 165, releaseDate: null },
    ]);
    const sets = await request(app.getHttpServer())
      .get(SETS)
      .set(asA)
      .expect(200);
    const setId = sets.body.items[0].id;
    await request(app.getHttpServer())
      .get(LIST)
      .set(asA)
      .query({ setId, page: 1, pageSize: 20 })
      .expect(200);
    expect(findMany).toHaveBeenCalledWith(
      listArgs({
        AND: [
          { OR: visibility(MOCK_USER_A_ID) },
          { setId: { equals: 'sv3pt5', mode: 'insensitive' } },
        ],
      }),
    );
  });

  it.each(['/cards', '/cards/swsh3-136'])(
    'no longer serves the legacy path %s',
    async (path) => {
      await request(app.getHttpServer()).get(path).set(asA).expect(404);
      expect(findMany).not.toHaveBeenCalled();
      expect(findUnique).not.toHaveBeenCalled();
    },
  );

  it('answers the page the Android app reads: items, page, pageSize, total', async () => {
    findMany.mockResolvedValue(
      Array.from({ length: 11 }, (_, index) => ({
        ...card,
        id: `swsh3-${index}`,
        collectionNumber: String(index),
      })),
    );

    await request(app.getHttpServer())
      .get(LIST)
      .set(asA)
      .query({ page: '2', pageSize: '10' })
      .expect(200)
      .expect(({ body }) => {
        expect(body).toEqual({
          items: [{ ...cardView, id: 'swsh3-10', number: '10' }],
          page: 2,
          pageSize: 10,
          total: 11,
        });
      });
    expect(findMany).toHaveBeenNthCalledWith(2, pageArgs(['swsh3-10']));
  });

  it('lists cards using the session user, without opt-in', async () => {
    await request(app.getHttpServer()).get(LIST).set(asA).expect(200);
    await request(app.getHttpServer()).get(LIST).set(asB).expect(200);
    // Deux lectures par requete (ordre, puis page) : la 1re de chaque requete.
    for (const [index, userId] of [MOCK_USER_A_ID, MOCK_USER_B_ID].entries()) {
      expect(findMany.mock.calls[index * 2][0]).toEqual(
        listArgs({ OR: visibility(userId) }),
      );
    }
  });

  it('combines filters with session visibility', async () => {
    findMany
      .mockResolvedValueOnce([
        { id: 'swsh3-136', types: ['Lightning'] },
        { id: 'other', types: ['Fire'] },
      ])
      .mockResolvedValueOnce([card]);
    await request(app.getHttpServer())
      .get(LIST)
      .set(asA)
      .query({ name: 'PIKACHU', type: 'lightning' })
      .expect(200)
      .expect(({ body }) => {
        expect(body.items.map((item: { id: string }) => item.id)).toEqual([
          'swsh3-136',
        ]);
        expect(body.total).toBe(1);
      });
    expect(findMany).toHaveBeenNthCalledWith(1, {
      where: {
        AND: [
          { OR: visibility(MOCK_USER_A_ID) },
          { name: { contains: 'PIKACHU', mode: 'insensitive' } },
        ],
      },
      select: listArgs({}).select,
    });
  });

  it('accepts the same card filters as the inventory, with the Android names', async () => {
    await request(app.getHttpServer())
      .get(LIST)
      .set(asA)
      .query({ number: '136', nationalPokedexNumber: '133', secret: 'false' })
      .expect(200);
    expect(findMany).toHaveBeenCalledWith(
      listArgs({
        AND: [
          { OR: visibility(MOCK_USER_A_ID) },
          {
            collectionNumber: { endsWith: '136' },
            pokedexNumbers: { has: 133 },
            OR: [{ isSecret: false }, { isSecret: null }],
          },
        ],
      }),
    );
  });

  it.each([
    'doublesOnly=true',
    'name=',
    'pokedex=25',
    'nationalPokedexNumber=0',
    'nationalPokedexNumber=2147483648',
  ])('rejects the parameter %s without querying', async (query) => {
    await request(app.getHttpServer())
      .get(`${LIST}?${query}`)
      .set(asA)
      .expect(400);
    expect(findMany).not.toHaveBeenCalled();
  });

  it.each(['unknown', 'userId'])(
    'rejects unsupported query parameter %s',
    async (parameter) => {
      await request(app.getHttpServer())
        .get(LIST)
        .set(asA)
        .query({ [parameter]: '1' })
        .expect(400);
      expect(findMany).not.toHaveBeenCalled();
    },
  );

  it('keeps the pagination stable: same order, no overlap between two pages', async () => {
    const ordered = ['10', '2', '1', '30'].map((n) => ({
      ...card,
      id: `swsh3-${n}`,
      collectionNumber: n,
    }));
    findMany.mockResolvedValue(ordered);
    const read = async (page: number) =>
      (
        await request(app.getHttpServer())
          .get(LIST)
          .set(asA)
          .query({ page, pageSize: 2 })
          .expect(200)
      ).body;

    const first = await read(1);
    const second = await read(2);

    expect(first.items.map((i: { id: string }) => i.id)).toEqual([
      'swsh3-1',
      'swsh3-2',
    ]);
    expect(second.items.map((i: { id: string }) => i.id)).toEqual([
      'swsh3-10',
      'swsh3-30',
    ]);
    expect([first.total, second.total]).toEqual([4, 4]);
  });

  it('filters by finish, number and sort, the names the app sends', async () => {
    await request(app.getHttpServer())
      .get(LIST)
      .set(asA)
      .query({ finish: 'reverse', number: '136', sort: 'name_asc' })
      .expect(200)
      .expect({ items: [cardView], page: 1, pageSize: 20, total: 1 });
    expect(findMany).toHaveBeenNthCalledWith(
      1,
      listArgs({
        AND: [
          { OR: visibility(MOCK_USER_A_ID) },
          { collectionNumber: { endsWith: '136' } },
          { OR: [{ hasReverse: true }, { hasReverse: null }] },
        ],
      }),
    );
  });

  it.each(['136', '0136'])('accepts printed number %s over HTTP', async (number) => {
    await request(app.getHttpServer())
      .get(LIST)
      .set(asA)
      .query({ number })
      .expect(200)
      .expect({ items: [cardView], page: 1, pageSize: 20, total: 1 });
  });

  it.each(['finish=promo', 'finish=Holo', 'finish=', 'sort=id_desc', 'sort='])(
    'rejects the value %s with VALIDATION_FAILED, without querying',
    async (query) => {
      await request(app.getHttpServer())
        .get(`${LIST}?${query}`)
        .set(asA)
        .expect(400)
        .expect(({ body }) => {
          expect(body.code).toBe('VALIDATION_FAILED');
        });
      expect(findMany).not.toHaveBeenCalled();
    },
  );

  it.each(['finish=holo', 'sort=name_asc'])(
    'still rejects %s on the scan route, whose rules do not change',
    async (query) => {
      await request(app.getHttpServer())
        .get(`${LIST}/match?name=Eevee&${query}`)
        .set(asA)
        .expect(400);
      expect(queryRaw).not.toHaveBeenCalled();
    },
  );

  it.each(['page=0', 'page=1.5', 'pageSize=101', 'page=1&page=2'])(
    'rejects invalid pagination %s',
    async (query) => {
      await request(app.getHttpServer())
        .get(`${LIST}?${query}`)
        .set(asA)
        .expect(400);
      expect(findMany).not.toHaveBeenCalled();
    },
  );

  it('rejects repeated filter parameters', async () => {
    await request(app.getHttpServer())
      .get(`${LIST}?name=one&name=two`)
      .set(asA)
      .expect(400);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('looks up an opaque card ID with session visibility, in the Android shape', async () => {
    await request(app.getHttpServer())
      .get(`${LIST}/swsh3-136`)
      .set(asA)
      .expect(200)
      .expect(cardView);
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 'swsh3-136', OR: visibility(MOCK_USER_A_ID) },
      include: WITH_SET,
    });
  });

  it('returns 404 CARD_NOT_FOUND for absent cards or cards belonging to another user', async () => {
    findUnique.mockResolvedValue(null);
    await request(app.getHttpServer())
      .get(`${LIST}/local-card`)
      .set(asB)
      .expect(404)
      .expect(({ body }) => {
        expect(body.code).toBe('CARD_NOT_FOUND');
        expect(body.statusCode).toBe(404);
      });
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 'local-card', OR: visibility(MOCK_USER_B_ID) },
      include: WITH_SET,
    });
  });

  it.each(['/catalog/cards/match', '/catalogue/cards/match'])(
    'does not serve the former POST route %s',
    async (path) => {
      await request(app.getHttpServer())
        .post(path)
        .set(asA)
        .send({ name: 'Eevee' })
        .expect(404);
      expect(queryRaw).not.toHaveBeenCalled();
    },
  );

  it.each(['/catalog/cards/match', '/catalogue/cards/match'])(
    'matches scanned text at %s and returns a page of complete cards',
    async (path) => {
      await request(app.getHttpServer())
        .get(path)
        .set(asA)
        .query({
          name: ' Eevee ',
          collectorNumber: '133/165',
          pokedexNumber: 133,
          page: 1,
          pageSize: 10,
        })
        .expect(200)
        .expect({
          items: [cardView],
          page: 1,
          pageSize: 10,
          total: 1,
        });

      expect(queryRaw.mock.calls[0].slice(1)).toEqual([
        'Eevee',
        133,
        '^0*133(/[0-9]+)?$',
        '165',
        MOCK_USER_A_ID,
        10,
        0,
      ]);
      expect(findMany).toHaveBeenCalledTimes(1);
      expect(findMany).toHaveBeenCalledWith({
        where: {
          id: { in: [card.id] },
          status: 'active',
          OR: visibility(MOCK_USER_A_ID),
        },
        include: WITH_SET,
      });
    },
  );

  it('uses scan matching when only a name is supplied', async () => {
    await request(app.getHttpServer())
      .get(`${LIST}/match`)
      .set(asA)
      .query({ name: 'Eevee' })
      .expect(200)
      .expect({ items: [cardView], page: 1, pageSize: 20, total: 1 });
    expect(queryRaw.mock.calls[0].slice(1)).toEqual([
      'Eevee',
      null,
      null,
      null,
      MOCK_USER_A_ID,
      20,
      0,
    ]);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it.each(['/catalog/cards/match', '/catalogue/cards/match', LIST])(
    'accepts a collector number alone at %s',
    async (path) => {
      await request(app.getHttpServer())
        .get(path)
        .set(asA)
        .query({ collectorNumber: '136/201', pageSize: 10 })
        .expect(200)
        .expect({ items: [cardView], page: 1, pageSize: 10, total: 1 });
      expect(queryRaw.mock.calls[0].slice(1)).toEqual([
        null,
        null,
        '^0*136(/[0-9]+)?$',
        '201',
        MOCK_USER_A_ID,
        10,
        0,
      ]);
    },
  );

  it('returns an empty page without querying when no scan criteria are supplied', async () => {
    await request(app.getHttpServer())
      .get(`${LIST}/match`)
      .set(asA)
      .expect(200)
      .expect({ items: [], page: 1, pageSize: 20, total: 0 });
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('accepts a Pokédex number alone with the catalogue pagination default', async () => {
    await request(app.getHttpServer())
      .get(`${LIST}/match`)
      .set(asA)
      .query({ pokedexNumber: 133 })
      .expect(200)
      .expect({ items: [cardView], page: 1, pageSize: 20, total: 1 });
    expect(queryRaw.mock.calls[0].slice(1)).toEqual([
      null,
      133,
      null,
      null,
      MOCK_USER_A_ID,
      20,
      0,
    ]);
  });

  it.each([
    'pokedexNumber=0',
    'pokedexNumber=1501',
    'collectorNumber=133',
    'collectorNumber=133/165&collectorNumber=1/2',
    'pokedexNumber=133&nationalPokedexNumber=133',
    'collectorNumber=133/165&type=fire',
    'pokedexNumber=133&pageSize=101',
    'setId=sv1',
    'unknown=value',
  ])('rejects invalid scan query %s', async (query) => {
    await request(app.getHttpServer())
      .get(`/catalogue/cards/match?${query}`)
      .set(asA)
      .expect(400);
    expect(findMany).not.toHaveBeenCalled();
    expect(queryRaw).not.toHaveBeenCalled();
  });

  describe('precise search verified at Cardex', () => {
    const precise = { setId: 'swsh3', name: 'Eevee', number: '136' };
    const sortable = {
      id: card.id,
      name: card.name,
      setId: card.setId,
      collectionNumber: card.collectionNumber,
      types: card.types,
    };

    it('answers 503 when the verification is unavailable, not an empty page', async () => {
      findMany.mockReset().mockResolvedValue([]);
      verifyCardByCriteria.mockResolvedValue({ status: 'unavailable' });

      await request(app.getHttpServer())
        .get(LIST)
        .set(asA)
        .query(precise)
        .expect(503);
      expect(verifyCardByCriteria).toHaveBeenCalledWith(precise);
    });

    it('verifies, searches again and returns the card with the usual JSON shape', async () => {
      findMany
        .mockReset()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([sortable])
        .mockResolvedValueOnce([card]);
      verifyCardByCriteria.mockResolvedValue({ status: 'found' });

      await request(app.getHttpServer())
        .get(LIST)
        .set(asA)
        .query(precise)
        .expect(200)
        .expect({ items: [cardView], page: 1, pageSize: 20, total: 1 });
      expect(verifyCardByCriteria).toHaveBeenCalledTimes(1);
    });

    it('answers the usual empty page when Cardex says absent', async () => {
      findMany.mockReset().mockResolvedValue([]);

      await request(app.getHttpServer())
        .get(LIST)
        .set(asA)
        .query(precise)
        .expect(200)
        .expect({ items: [], page: 1, pageSize: 20, total: 0 });
    });

    it('does not verify on the match route', async () => {
      queryRaw.mockResolvedValue([{ ids: [], total: 0n }]);

      await request(app.getHttpServer())
        .get(`${LIST}/match`)
        .set(asA)
        .query({ name: 'Eevee' })
        .expect(200);
      expect(verifyCardByCriteria).not.toHaveBeenCalled();
    });
  });
});
