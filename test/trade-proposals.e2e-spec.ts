import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import {
  MOCK_TOKEN_USER_A,
  MOCK_USER_A_ID,
  MOCK_USER_B_ID,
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
const PROPOSAL = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';

// Formes lues par l'application Android (`ProposalDto`, `ProposalPageDto`, `ProposalCardDto`,
// `ContactDto`, `PublicProfileDto` de TradesDtos.kt) : ni plus, ni moins de cles.
const PROPOSAL_KEYS = [
  'id',
  'offerId',
  'offeredCards',
  'owner',
  'quantity',
  'requester',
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

const profile = (id: string, username: string) => ({
  id,
  username,
  displayName: username,
  visibility: 'public',
  avatarId: null,
});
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
const proposal = (overrides: Record<string, unknown> = {}) => ({
  id: PROPOSAL,
  offerId: OFFER,
  requesterId: MOCK_USER_A_ID,
  ownerId: MOCK_USER_B_ID,
  quantity: 2,
  status: 'pending',
  revision: 1,
  requester: profile(MOCK_USER_A_ID, 'TrainerA'),
  owner: profile(MOCK_USER_B_ID, 'TrainerB'),
  cards: [{ itemId: 7, cardId: card.id, finish: 'holo', quantity: 1, card }],
  offer: {
    status: 'active',
    quantity: 3,
    item: { userId: MOCK_USER_B_ID, quantity: 5, card: { ownerId: null } },
  },
  ...overrides,
});
const offer = (overrides: Record<string, unknown> = {}) => ({
  id: OFFER,
  ownerId: MOCK_USER_B_ID,
  status: 'active',
  quantity: 3,
  item: { userId: MOCK_USER_B_ID, quantity: 5, card: { ownerId: null } },
  ...overrides,
});

describe('Trade proposals over HTTP (e2e, mocked Prisma)', () => {
  let app: INestApplication<App>;
  const prisma = {
    profile: {
      createMany: jest.fn(),
      updateMany: jest.fn(),
    },
    friendship: { findMany: jest.fn() },
    item: { findMany: jest.fn() },
    tradeOffer: { findFirst: jest.fn() },
    tradeProposal: {
      create: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      update: jest.fn(),
    },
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
    jest.resetAllMocks();
    prisma.$executeRaw.mockResolvedValue(0);
    prisma.friendship.findMany.mockResolvedValue([]);
    prisma.tradeProposal.findMany.mockResolvedValue([proposal()]);
    prisma.tradeProposal.count.mockResolvedValue(1);
    prisma.item.findMany.mockResolvedValue([]);
    prisma.$transaction.mockImplementation((work: (tx: unknown) => unknown) =>
      work(prisma),
    );
  });

  it.each([
    ['get', '/trade-proposals?direction=incoming'],
    ['post', '/trade-proposals'],
    ['get', `/trade-proposals/${PROPOSAL}`],
    ['post', `/trade-proposals/${PROPOSAL}/accept`],
    ['post', `/trade-proposals/${PROPOSAL}/reject`],
    ['post', `/trade-proposals/${PROPOSAL}/cancel`],
    ['post', `/trade-proposals/${PROPOSAL}/complete`],
    ['get', `/trade-proposals/${PROPOSAL}/contact`],
  ] as const)(
    'answers 401 UNAUTHORIZED to %s %s without a token',
    async (verb, path) => {
      const response = await request(app.getHttpServer())
        [verb](path)
        .expect(401);
      expect(response.body).toMatchObject({ code: 'UNAUTHORIZED' });
    },
  );

  describe('POST /trade-proposals', () => {
    it('creates a proposal with a card in return and answers the exact ProposalDto (201)', async () => {
      prisma.item.findMany.mockResolvedValue([
        {
          id: 7,
          cardId: card.id,
          finish: 'holo',
          quantity: 2,
          card: { ownerId: null },
        },
      ]);
      prisma.tradeOffer.findFirst.mockResolvedValue(offer());
      prisma.tradeProposal.create.mockResolvedValue(proposal());

      const response = await request(app.getHttpServer())
        .post('/trade-proposals')
        .set(asA)
        .send({
          offerId: OFFER,
          quantity: 2,
          offeredItems: [{ itemId: '7', quantity: 1 }],
        })
        .expect(201);

      expect(Object.keys(response.body).sort()).toEqual(PROPOSAL_KEYS);
      expect(Object.keys(response.body.requester).sort()).toEqual(PROFILE_KEYS);
      expect(Object.keys(response.body.owner).sort()).toEqual(PROFILE_KEYS);
      expect(Object.keys(response.body.offeredCards[0]).sort()).toEqual([
        'card',
        'finish',
        'quantity',
      ]);
      expect(response.body).toMatchObject({
        status: 'pending',
        revision: 1,
        quantity: 2,
        offerId: OFFER,
      });
      expect(JSON.stringify(response.body)).not.toMatch(
        /itemId|contactMessage/,
      );
      expect(prisma.profile.createMany).toHaveBeenCalled();
    });

    it('creates a simple request without offeredItems', async () => {
      prisma.tradeOffer.findFirst.mockResolvedValue(offer());
      prisma.tradeProposal.create.mockResolvedValue(proposal({ cards: [] }));
      const response = await request(app.getHttpServer())
        .post('/trade-proposals')
        .set(asA)
        .send({ offerId: OFFER, quantity: 1 })
        .expect(201);
      expect(response.body.offeredCards).toEqual([]);
    });

    it.each([
      [
        { offerId: OFFER, quantity: 0 },
        { field: 'quantity', code: 'NOT_POSITIVE' },
      ],
      [
        {
          offerId: OFFER,
          quantity: 1,
          offeredItems: [{ itemId: '1', quantity: 0 }],
        },
        { field: 'offeredItems', code: 'INVALID' },
      ],
      [
        {
          offerId: OFFER,
          quantity: 1,
          offeredItems: [
            { itemId: '1', quantity: 1 },
            { itemId: '1', quantity: 1 },
          ],
        },
        { field: 'offeredItems', code: 'INVALID' },
      ],
    ])('answers 400 VALIDATION_FAILED to %j', async (body, error) => {
      const response = await request(app.getHttpServer())
        .post('/trade-proposals')
        .set(asA)
        .send(body)
        .expect(400);
      expect(response.body).toMatchObject({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        errors: expect.arrayContaining([error]),
      });
    });

    it('answers 404 OFFER_NOT_FOUND, 400 on the own offer, and 409 OFFER_UNAVAILABLE', async () => {
      prisma.tradeOffer.findFirst.mockResolvedValueOnce(null);
      const missing = await request(app.getHttpServer())
        .post('/trade-proposals')
        .set(asA)
        .send({ offerId: OFFER, quantity: 1 })
        .expect(404);
      expect(missing.body.code).toBe('OFFER_NOT_FOUND');

      prisma.tradeOffer.findFirst.mockResolvedValueOnce(
        offer({
          ownerId: MOCK_USER_A_ID,
          item: {
            userId: MOCK_USER_A_ID,
            quantity: 5,
            card: { ownerId: null },
          },
        }),
      );
      const own = await request(app.getHttpServer())
        .post('/trade-proposals')
        .set(asA)
        .send({ offerId: OFFER, quantity: 1 })
        .expect(400);
      expect(own.body).toMatchObject({
        code: 'VALIDATION_FAILED',
        errors: [{ field: 'offerId', code: 'OWN_OFFER' }],
      });

      prisma.tradeOffer.findFirst.mockResolvedValueOnce(offer({ quantity: 1 }));
      const tooMany = await request(app.getHttpServer())
        .post('/trade-proposals')
        .set(asA)
        .send({ offerId: OFFER, quantity: 2 })
        .expect(409);
      expect(tooMany.body.code).toBe('OFFER_UNAVAILABLE');
    });
  });

  describe('GET /trade-proposals', () => {
    it('answers the exact ProposalPageDto', async () => {
      const response = await request(app.getHttpServer())
        .get(
          '/trade-proposals?direction=outgoing&status=pending&page=1&pageSize=20',
        )
        .set(asA)
        .expect(200);
      expect(Object.keys(response.body).sort()).toEqual([
        'items',
        'page',
        'pageSize',
        'total',
      ]);
      expect(response.body).toMatchObject({ page: 1, pageSize: 20, total: 1 });
      expect(Object.keys(response.body.items[0]).sort()).toEqual(PROPOSAL_KEYS);
      expect(prisma.tradeProposal.findMany.mock.calls[0][0].where).toEqual({
        requesterId: MOCK_USER_A_ID,
        status: 'pending',
      });
    });

    it.each([
      '/trade-proposals',
      '/trade-proposals?direction=sideways',
      '/trade-proposals?direction=incoming&status=done',
      '/trade-proposals?direction=incoming&page=0',
      '/trade-proposals?direction=incoming&pageSize=101',
    ])('answers 400 to %s', async (path) => {
      await request(app.getHttpServer()).get(path).set(asA).expect(400);
    });
  });

  describe('GET /trade-proposals/:id', () => {
    it('answers the ProposalDto to a participant', async () => {
      prisma.tradeProposal.findFirst.mockResolvedValue(proposal());
      const response = await request(app.getHttpServer())
        .get(`/trade-proposals/${PROPOSAL}`)
        .set(asA)
        .expect(200);
      expect(Object.keys(response.body).sort()).toEqual(PROPOSAL_KEYS);
    });

    it('answers 404 PROPOSAL_NOT_FOUND to a non-participant and to a malformed id', async () => {
      prisma.tradeProposal.findFirst.mockResolvedValue(null);
      for (const id of [PROPOSAL, '12']) {
        const response = await request(app.getHttpServer())
          .get(`/trade-proposals/${id}`)
          .set(asA)
          .expect(404);
        expect(response.body.code).toBe('PROPOSAL_NOT_FOUND');
      }
    });
  });

  describe('transitions', () => {
    it.each(['accept', 'reject', 'cancel'] as const)(
      'POST /%s answers 200 with the next revision',
      async (action) => {
        const owner = action !== 'cancel';
        prisma.tradeProposal.findFirst.mockResolvedValue(
          proposal({
            // l'utilisateur A est le demandeur : il annule ; pour accepter/refuser il est proprietaire
            requesterId: owner ? MOCK_USER_B_ID : MOCK_USER_A_ID,
            ownerId: owner ? MOCK_USER_A_ID : MOCK_USER_B_ID,
            cards: [],
            offer: {
              status: 'active',
              quantity: 3,
              item: {
                userId: owner ? MOCK_USER_A_ID : MOCK_USER_B_ID,
                quantity: 5,
                card: { ownerId: null },
              },
            },
          }),
        );
        prisma.tradeProposal.update.mockResolvedValue(
          proposal({ status: 'cancelled', revision: 2, cards: [] }),
        );
        const response = await request(app.getHttpServer())
          .post(`/trade-proposals/${PROPOSAL}/${action}`)
          .set(asA)
          .send({ expectedRevision: 1 })
          .expect(200);
        expect(Object.keys(response.body).sort()).toEqual(PROPOSAL_KEYS);
        expect(response.body.revision).toBe(2);
      },
    );

    it('POST /complete answers 200 completed to a participant of an accepted proposal, 409 otherwise', async () => {
      prisma.tradeProposal.findFirst.mockResolvedValue(
        proposal({ status: 'accepted', revision: 2, cards: [] }),
      );
      prisma.tradeProposal.update.mockResolvedValue(
        proposal({ status: 'completed', revision: 3, cards: [] }),
      );
      const done = await request(app.getHttpServer())
        .post(`/trade-proposals/${PROPOSAL}/complete`)
        .set(asA)
        .send({ expectedRevision: 2 })
        .expect(200);
      expect(done.body).toMatchObject({ status: 'completed', revision: 3 });

      prisma.tradeProposal.findFirst.mockResolvedValue(
        proposal({ status: 'completed', revision: 3, cards: [] }),
      );
      const again = await request(app.getHttpServer())
        .post(`/trade-proposals/${PROPOSAL}/complete`)
        .set(asA)
        .send({ expectedRevision: 3 })
        .expect(409);
      expect(again.body.code).toBe('INVALID_TRANSITION');

      prisma.tradeProposal.findFirst.mockResolvedValue(null);
      const stranger = await request(app.getHttpServer())
        .post(`/trade-proposals/${PROPOSAL}/complete`)
        .set(asA)
        .send({ expectedRevision: 2 })
        .expect(404);
      expect(stranger.body.code).toBe('PROPOSAL_NOT_FOUND');
    });

    it('answers 409 REVISION_CONFLICT, 409 INVALID_TRANSITION and 409 OFFER_UNAVAILABLE', async () => {
      prisma.tradeProposal.findFirst.mockResolvedValue(
        proposal({ revision: 3 }),
      );
      const stale = await request(app.getHttpServer())
        .post(`/trade-proposals/${PROPOSAL}/cancel`)
        .set(asA)
        .send({ expectedRevision: 1 })
        .expect(409);
      expect(stale.body.code).toBe('REVISION_CONFLICT');

      // A est le demandeur : accepter est reserve au proprietaire
      prisma.tradeProposal.findFirst.mockResolvedValue(proposal());
      const forbidden = await request(app.getHttpServer())
        .post(`/trade-proposals/${PROPOSAL}/accept`)
        .set(asA)
        .send({ expectedRevision: 1 })
        .expect(409);
      expect(forbidden.body.code).toBe('INVALID_TRANSITION');

      prisma.tradeProposal.findFirst.mockResolvedValue(
        proposal({
          requesterId: MOCK_USER_B_ID,
          ownerId: MOCK_USER_A_ID,
          offer: {
            status: 'withdrawn',
            quantity: 3,
            item: {
              userId: MOCK_USER_A_ID,
              quantity: 5,
              card: { ownerId: null },
            },
          },
        }),
      );
      const unavailable = await request(app.getHttpServer())
        .post(`/trade-proposals/${PROPOSAL}/accept`)
        .set(asA)
        .send({ expectedRevision: 1 })
        .expect(409);
      expect(unavailable.body.code).toBe('OFFER_UNAVAILABLE');
    });

    it('answers 400 to a body without expectedRevision and 404 to a non-participant', async () => {
      await request(app.getHttpServer())
        .post(`/trade-proposals/${PROPOSAL}/accept`)
        .set(asA)
        .send({})
        .expect(400);
      prisma.tradeProposal.findFirst.mockResolvedValue(null);
      const response = await request(app.getHttpServer())
        .post(`/trade-proposals/${PROPOSAL}/accept`)
        .set(asA)
        .send({ expectedRevision: 1 })
        .expect(404);
      expect(response.body.code).toBe('PROPOSAL_NOT_FOUND');
    });
  });

  describe('GET /trade-proposals/:id/contact', () => {
    const withContact = (status: string) => ({
      status,
      requester: {
        id: MOCK_USER_A_ID,
        username: 'TrainerA',
        contactMessage: null,
      },
      owner: {
        id: MOCK_USER_B_ID,
        username: 'TrainerB',
        contactMessage: 'Discord B',
      },
    });

    it('answers the exact ContactDto once accepted', async () => {
      prisma.tradeProposal.findFirst.mockResolvedValue(withContact('accepted'));
      const response = await request(app.getHttpServer())
        .get(`/trade-proposals/${PROPOSAL}/contact`)
        .set(asA)
        .expect(200);
      expect(Object.keys(response.body)).toEqual(['participants']);
      expect(response.body.participants).toEqual([
        {
          profileId: MOCK_USER_A_ID,
          username: 'TrainerA',
          contactMessage: null,
        },
        {
          profileId: MOCK_USER_B_ID,
          username: 'TrainerB',
          contactMessage: 'Discord B',
        },
      ]);
    });

    it('answers 403 CONTACT_NOT_AVAILABLE when not accepted, 404 to a non-participant', async () => {
      prisma.tradeProposal.findFirst.mockResolvedValueOnce(
        withContact('cancelled'),
      );
      const refused = await request(app.getHttpServer())
        .get(`/trade-proposals/${PROPOSAL}/contact`)
        .set(asA)
        .expect(403);
      expect(refused.body).toMatchObject({
        statusCode: 403,
        code: 'CONTACT_NOT_AVAILABLE',
      });

      prisma.tradeProposal.findFirst.mockResolvedValueOnce(null);
      await request(app.getHttpServer())
        .get(`/trade-proposals/${PROPOSAL}/contact`)
        .set(asA)
        .expect(404);
    });
  });
});
