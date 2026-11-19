import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import {
  MOCK_TOKEN_USER_A,
  MOCK_USER_A_ID,
} from '../src/auth-guard/mock-session.lookup';
import {
  CATALOG_QUEUE_EVENTS_TOKEN,
  CATALOG_QUEUE_TOKEN,
} from '../src/catalog/catalog-queue.service';
import {
  CatalogVerifier,
  StubCatalogVerifier,
} from '../src/collection/catalog-verifier';
import { PrismaService } from '../src/prisma/prisma.service';

const asA = { Authorization: `Bearer ${MOCK_TOKEN_USER_A}` };
const OFFER = '0f1e2d3c-4b5a-4697-8a9b-0c1d2e3f4a5b';

// Formes lues par l'application Android (`OfferDto` et `PublicProfileDto` du frontend) :
// id, owner, offeredCard{card, finish}, quantity, status, revision.
const OFFER_KEYS = [
  'id',
  'offeredCard',
  'owner',
  'quantity',
  'revision',
  'status',
];

const PROFILE_KEYS = [
  'avatarUrl',
  'displayName',
  'id',
  'username',
  'visibility',
];
const OWNER_ROW = {
  id: MOCK_USER_A_ID,
  username: 'ash',
  displayName: 'Ash K.',
  visibility: 'public',
  avatarId: null,
};

const card = {
  id: 'swsh3-136',
  providerId: 'swsh3-136',
  ownerId: null,
  setId: 'swsh3',
  set: { name: 'Darkness Ablaze', total: 201 },
  name: 'Eevee',
  collectionNumber: '136',
  pokedexNumbers: [133],
  rarity: 'Rare',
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
  updatedAt: new Date('2026-11-01T00:00:00.000Z'),
};
const record = (overrides: Record<string, unknown> = {}) => ({
  id: OFFER,
  quantity: 2,
  revision: 1,
  status: 'active',
  owner: OWNER_ROW,
  item: { userId: MOCK_USER_A_ID, finish: 'holo', quantity: 5, card },
  ...overrides,
});

describe('Trade offers over HTTP (e2e, mocked Prisma)', () => {
  let app: INestApplication<App>;
  const prisma = {
    item: { findFirst: jest.fn() },
    tradeOffer: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    profile: { createMany: jest.fn(), updateMany: jest.fn() },
    friendship: { findMany: jest.fn() },
    $queryRaw: jest.fn(),
    $executeRaw: jest.fn(),
    $transaction: jest.fn(),
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(CatalogVerifier)
      .useClass(StubCatalogVerifier)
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
    for (const fn of [
      prisma.item.findFirst,
      prisma.tradeOffer.findFirst,
      prisma.tradeOffer.findMany,
      prisma.tradeOffer.count,
      prisma.tradeOffer.create,
      prisma.tradeOffer.update,
      prisma.profile.createMany,
      prisma.profile.updateMany,
      prisma.friendship.findMany,
      prisma.$queryRaw,
      prisma.$executeRaw,
      prisma.$transaction,
    ])
      fn.mockReset();
    prisma.friendship.findMany.mockResolvedValue([]);
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.$executeRaw.mockResolvedValue(0);
    prisma.tradeOffer.findMany.mockResolvedValue([record()]);
    prisma.tradeOffer.count.mockResolvedValue(1);
    prisma.$transaction.mockImplementation((work: (tx: unknown) => unknown) =>
      work(prisma),
    );
  });

  it.each([
    ['get', '/trade-offers'],
    ['post', '/trade-offers'],
    ['get', `/trade-offers/${OFFER}`],
    ['patch', `/trade-offers/${OFFER}`],
    ['delete', `/trade-offers/${OFFER}?expectedRevision=1`],
  ] as const)(
    'answers 401 UNAUTHORIZED to %s %s without a token',
    async (verb, path) => {
      const response = await request(app.getHttpServer())
        [verb](path)
        .expect(401);

      expect(response.body).toMatchObject({ code: 'UNAUTHORIZED' });
    },
  );

  it('POST declares an offer and answers the OfferDto the app reads (201)', async () => {
    prisma.item.findFirst.mockResolvedValue({
      id: 7,
      quantity: 5,
      card: { ownerId: null },
    });
    prisma.tradeOffer.findFirst.mockResolvedValue(null);
    prisma.tradeOffer.create.mockResolvedValue(record());

    const response = await request(app.getHttpServer())
      .post('/trade-offers')
      .set(asA)
      .send({ itemId: '7', quantity: 2 })
      .expect(201);

    expect(Object.keys(response.body).sort()).toEqual(OFFER_KEYS);
    expect(response.body).toMatchObject({
      id: OFFER,
      quantity: 2,
      status: 'active',
      revision: 1,
      owner: { id: MOCK_USER_A_ID, username: 'ash', displayName: 'Ash K.' },
      offeredCard: { finish: 'holo', card: { id: 'swsh3-136' } },
    });
    expect(Object.keys(response.body.owner).sort()).toEqual(PROFILE_KEYS);
    expect(Object.keys(response.body.offeredCard).sort()).toEqual([
      'card',
      'finish',
    ]);
    // Le profil du propriétaire est assuré. Le nombre d'appels n'est pas fixé : le garde de session
    // (premier appel d'un compte, mémorisé 10 minutes) et le service peuvent chacun en faire un.
    expect(prisma.profile.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        // Le pseudo vient de la session (jeton simulé du compte A) : id, pseudo et nom affiché.
        data: {
          id: MOCK_USER_A_ID,
          username: 'TrainerA',
          displayName: 'TrainerA',
        },
        skipDuplicates: true,
      }),
    );
    expect(prisma.tradeOffer.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { itemId: 7, ownerId: MOCK_USER_A_ID, quantity: 2 },
      }),
    );
  });

  it('POST answers 400 VALIDATION_FAILED for a bad body, 404 for a foreign possession, 409 above the stock', async () => {
    const bad = await request(app.getHttpServer())
      .post('/trade-offers')
      .set(asA)
      .send({ itemId: 'abc', quantity: 0 })
      .expect(400);
    expect(bad.body).toMatchObject({ code: 'VALIDATION_FAILED' });

    prisma.item.findFirst.mockResolvedValueOnce(null);
    const foreign = await request(app.getHttpServer())
      .post('/trade-offers')
      .set(asA)
      .send({ itemId: 9, quantity: 1 })
      .expect(404);
    expect(foreign.body).toMatchObject({ code: 'ITEM_NOT_FOUND' });

    prisma.item.findFirst.mockResolvedValueOnce({
      id: 7,
      quantity: 1,
      card: { ownerId: null },
    });
    const tooMany = await request(app.getHttpServer())
      .post('/trade-offers')
      .set(asA)
      .send({ itemId: 7, quantity: 2 })
      .expect(409);
    expect(tooMany.body).toMatchObject({ code: 'OFFER_UNAVAILABLE' });
  });

  it('GET lists a page of offers with the exact keys of OfferPageDto, OfferDto and PublicProfileDto', async () => {
    const response = await request(app.getHttpServer())
      .get('/trade-offers?page=1&pageSize=10')
      .set(asA)
      .expect(200);

    expect(Object.keys(response.body).sort()).toEqual([
      'items',
      'page',
      'pageSize',
      'total',
    ]);
    expect(Object.keys(response.body.items[0]).sort()).toEqual(OFFER_KEYS);
    expect(Object.keys(response.body.items[0].owner).sort()).toEqual(
      PROFILE_KEYS,
    );
    expect(response.body).toMatchObject({ page: 1, pageSize: 10, total: 1 });
  });

  it('GET reads every filter of the app and applies the visibility of the account', async () => {
    const friend = '33333333-3333-4333-8333-333333333333';
    prisma.friendship.findMany.mockResolvedValue([
      { userLowId: MOCK_USER_A_ID, userHighId: friend },
    ]);

    await request(app.getHttpServer())
      .get(
        `/trade-offers?page=1&pageSize=20&cardId=swsh3-136&setId=swsh3&name=eev&rarity=Rare&finish=holo&nationalPokedexNumber=133&ownerId=${friend}&matchesMyWishlist=true`,
      )
      .set(asA)
      .expect(200);

    const { where } = prisma.tradeOffer.findMany.mock.calls[0][0] as {
      where: { AND: Array<Record<string, unknown>> };
    };
    expect(where.AND[0]).toEqual({ status: 'active' });
    expect(where.AND[1]).toEqual({
      OR: [
        { item: { userId: MOCK_USER_A_ID } },
        { owner: { visibility: 'public' } },
        { ownerId: { in: [friend] } },
      ],
    });
    expect(where.AND).toHaveLength(8);
  });

  it.each([
    ['color=red'],
    ['page=0'],
    ['pageSize=101'],
    ['finish=promo'],
    ['nationalPokedexNumber=0'],
    ['ownerId=someone-else'],
    ['matchesMyWishlist=maybe'],
    ['name='],
  ])('GET %s answers 400 VALIDATION_FAILED', async (query) => {
    const response = await request(app.getHttpServer())
      .get(`/trade-offers?${query}`)
      .set(asA)
      .expect(400);

    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('GET :id answers one offer, 404 OFFER_NOT_FOUND for a malformed or unknown id', async () => {
    prisma.tradeOffer.findFirst.mockResolvedValueOnce(record());
    await request(app.getHttpServer())
      .get(`/trade-offers/${OFFER}`)
      .set(asA)
      .expect(200);

    const malformed = await request(app.getHttpServer())
      .get('/trade-offers/not-a-uuid')
      .set(asA)
      .expect(404);
    expect(malformed.body).toMatchObject({ code: 'OFFER_NOT_FOUND' });

    prisma.tradeOffer.findFirst.mockResolvedValueOnce(null);
    await request(app.getHttpServer())
      .get(`/trade-offers/${OFFER}`)
      .set(asA)
      .expect(404);
  });

  it('GET :id also answers a withdrawn offer to a participant of a proposal, with the same OfferDto keys', async () => {
    prisma.tradeOffer.findFirst.mockResolvedValueOnce(
      record({ status: 'withdrawn' }),
    );

    const response = await request(app.getHttpServer())
      .get(`/trade-offers/${OFFER}`)
      .set(asA)
      .expect(200);

    expect(response.body).toMatchObject({ id: OFFER, status: 'withdrawn' });
    expect(Object.keys(response.body).sort()).toEqual(OFFER_KEYS);
    expect(prisma.tradeOffer.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { id: OFFER },
            {
              OR: [
                {
                  proposals: {
                    some: {
                      OR: [
                        { requesterId: MOCK_USER_A_ID },
                        { ownerId: MOCK_USER_A_ID },
                      ],
                    },
                  },
                },
                expect.anything(),
              ],
            },
          ],
        },
      }),
    );
  });

  it('PATCH changes the quantity; a stale revision answers 409 REVISION_CONFLICT', async () => {
    prisma.tradeOffer.findFirst.mockResolvedValue(record());
    prisma.tradeOffer.update.mockResolvedValue(
      record({ quantity: 4, revision: 2 }),
    );

    const changed = await request(app.getHttpServer())
      .patch(`/trade-offers/${OFFER}`)
      .set(asA)
      .send({ quantity: 4, expectedRevision: 1 })
      .expect(200);
    expect(changed.body).toMatchObject({ quantity: 4, revision: 2 });

    const stale = await request(app.getHttpServer())
      .patch(`/trade-offers/${OFFER}`)
      .set(asA)
      .send({ quantity: 4, expectedRevision: 9 })
      .expect(409);
    expect(stale.body).toMatchObject({ code: 'REVISION_CONFLICT' });
  });

  it('DELETE withdraws the offer and answers its id; the revision is required', async () => {
    prisma.tradeOffer.findFirst.mockResolvedValue({
      revision: 1,
      status: 'active',
    });
    prisma.tradeOffer.update.mockResolvedValue({});

    const done = await request(app.getHttpServer())
      .delete(`/trade-offers/${OFFER}?expectedRevision=1`)
      .set(asA)
      .expect(200);
    expect(done.body).toEqual({ id: OFFER });

    await request(app.getHttpServer())
      .delete(`/trade-offers/${OFFER}`)
      .set(asA)
      .expect(400);
  });
});
