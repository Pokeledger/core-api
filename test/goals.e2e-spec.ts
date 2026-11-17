import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import {
  CatalogVerifier,
  StubCatalogVerifier,
} from '../src/collection/catalog-verifier';
import {
  MOCK_TOKEN_USER_A,
  MOCK_USER_A_ID,
} from '../src/auth-guard/mock-session.lookup';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  CATALOG_QUEUE_EVENTS_TOKEN,
  CATALOG_QUEUE_TOKEN,
} from '../src/catalog/catalog-queue.service';

const CARD = {
  id: 'sv1-1',
  providerId: 'sv1-1',
  ownerId: null,
  setId: 'sv1',
  set: { name: 'Scarlet & Violet', total: 198 },
  name: 'Bulbasaur',
  collectionNumber: '1',
  pokedexNumbers: [1],
  rarity: 'Common',
  supertype: 'Pokémon',
  types: ['Grass'],
  subtypes: [],
  evolvesFrom: null,
  imageSmall: null,
  imageLarge: null,
  isSecret: null,
  hasNormal: null,
  hasHolo: null,
  hasReverse: null,
  status: 'active',
  updatedAt: new Date('2026-11-04T10:00:00.000Z'),
};
const GOAL = {
  id: 5,
  name: 'Ma wishlist',
  kind: 'wishlist',
  setId: null,
  set: null,
  cards: [{ targetQuantity: 2, priority: 'high', card: CARD }],
};
const asA = { Authorization: `Bearer ${MOCK_TOKEN_USER_A}` };

describe('Goals over HTTP (e2e, mocked Prisma)', () => {
  let app: INestApplication<App>;
  const prisma = {
    objective: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    objectiveCard: { deleteMany: jest.fn(), createMany: jest.fn() },
    catalogSet: { findUnique: jest.fn() },
    card: { findMany: jest.fn() },
    item: { findMany: jest.fn() },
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
    for (const model of [
      prisma.objective,
      prisma.objectiveCard,
      prisma.catalogSet,
      prisma.card,
      prisma.item,
    ]) {
      for (const method of Object.values(model)) method.mockReset();
    }
    prisma.$transaction.mockReset();
    prisma.$transaction.mockImplementation((work: (tx: unknown) => unknown) =>
      work(prisma),
    );
    prisma.objective.findMany.mockResolvedValue([GOAL]);
    prisma.objective.findFirst.mockResolvedValue(GOAL);
    prisma.item.findMany.mockResolvedValue([{ cardId: 'sv1-1', quantity: 1 }]);
    prisma.card.findMany.mockResolvedValue([{ id: 'sv1-1' }]);
  });

  it.each([
    ['get', '/goals'],
    ['get', '/goals/missing'],
    ['get', '/goals/1'],
    ['post', '/goals'],
    ['patch', '/goals/1'],
    ['delete', '/goals/1'],
  ] as const)('answers 401 to %s %s without a token', async (method, path) => {
    const response = await request(app.getHttpServer())[method](path);

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('GET /goals answers the summaries with the progress of the contract', async () => {
    const response = await request(app.getHttpServer()).get('/goals').set(asA);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      items: [
        {
          id: '5',
          name: 'Ma wishlist',
          kind: 'wishlist',
          setId: null,
          setName: null,
          targetCount: 1,
          progress: {
            completed: 0,
            total: 1,
            acquired: 1,
            target: 2,
            missing: 1,
          },
        },
      ],
    });
    expect(prisma.objective.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: MOCK_USER_A_ID } }),
    );
  });

  it('GET /goals/missing is not read as a goal id', async () => {
    const response = await request(app.getHttpServer())
      .get('/goals/missing')
      .set(asA);

    expect(response.status).toBe(200);
    expect(response.body.items[0]).toMatchObject({
      missing: 1,
      priority: 'high',
      goalCount: 1,
    });
  });

  it('GET /goals/:id answers the targets with owned and a nullable isSecret', async () => {
    const response = await request(app.getHttpServer())
      .get('/goals/5?sort=number')
      .set(asA);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: '5',
      secretProgress: null,
      targets: [
        {
          targetQuantity: 2,
          priority: 'high',
          owned: 1,
          isSecret: null,
          card: {
            id: 'sv1-1',
            availableFinishes: ['normal', 'holo', 'reverse'],
          },
        },
      ],
    });
  });

  it.each([
    ['/goals/abc', 404, 'GOAL_NOT_FOUND'],
    ['/goals/99999999999', 404, 'GOAL_NOT_FOUND'],
    ['/goals/5?sort=name', 400, 'VALIDATION_FAILED'],
  ])('GET %s answers %i %s', async (path, status, code) => {
    const response = await request(app.getHttpServer()).get(path).set(asA);

    expect(response.status).toBe(status);
    expect(response.body).toMatchObject({ code });
  });

  it('answers GOAL_NOT_FOUND for a goal of another account', async () => {
    prisma.objective.findFirst.mockResolvedValue(null);

    const response = await request(app.getHttpServer())
      .get('/goals/5')
      .set(asA);

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'GOAL_NOT_FOUND' });
  });

  it('POST /goals answers 201 with the full goal and takes the user from the session', async () => {
    prisma.objective.create.mockResolvedValue({ id: 5 });

    const response = await request(app.getHttpServer())
      .post('/goals')
      .set(asA)
      .send({
        name: 'Ma wishlist',
        kind: 'wishlist',
        targets: [{ cardId: 'sv1-1', targetQuantity: 2, priority: 'high' }],
      });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ id: '5', kind: 'wishlist' });
    expect(prisma.objective.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ userId: MOCK_USER_A_ID }),
      }),
    );
  });

  it('POST /goals answers one code per invalid field', async () => {
    const response = await request(app.getHttpServer())
      .post('/goals')
      .set(asA)
      .send({ name: '', kind: 'bad', userId: 'someone-else' });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: 'VALIDATION_FAILED',
      errors: [
        { field: 'userId', code: 'INVALID' },
        { field: 'name', code: 'REQUIRED' },
        { field: 'kind', code: 'INVALID' },
      ],
    });
    expect(prisma.objective.create).not.toHaveBeenCalled();
  });

  it('PATCH /goals/:id answers 200 with the full goal', async () => {
    prisma.objective.updateMany.mockResolvedValue({ count: 1 });

    const response = await request(app.getHttpServer())
      .patch('/goals/5')
      .set(asA)
      .send({
        name: 'Neuf',
        targets: [{ cardId: 'sv1-1', targetQuantity: 1, priority: 'low' }],
      });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: '5' });
  });

  it('DELETE /goals/:id answers the removed id, then 404', async () => {
    prisma.objective.deleteMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    const agent = request(app.getHttpServer());

    const first = await agent.delete('/goals/5').set(asA);
    const second = await request(app.getHttpServer())
      .delete('/goals/5')
      .set(asA);

    expect(first.status).toBe(200);
    expect(first.body).toEqual({ id: '5' });
    expect(second.status).toBe(404);
    expect(second.body).toMatchObject({ code: 'GOAL_NOT_FOUND' });
  });

  it('no longer exposes a separate wishlist route or per-card routes', async () => {
    for (const [method, path] of [
      ['post', '/wishlist'],
      ['post', '/goals/5/cards'],
      ['post', '/goals/from-set/sv1'],
    ] as const) {
      const response = await request(app.getHttpServer())
        [method](path)
        .set(asA);
      expect(response.status).toBe(404);
    }
  });
});
