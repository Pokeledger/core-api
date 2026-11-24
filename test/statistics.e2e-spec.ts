import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import {
  CatalogVerifier,
  StubCatalogVerifier,
} from '../src/collection/catalog-verifier';
import { MOCK_TOKEN_USER_A } from '../src/auth-guard/mock-session.lookup';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  CATALOG_QUEUE_EVENTS_TOKEN,
  CATALOG_QUEUE_TOKEN,
} from '../src/catalog/catalog-queue.service';

const asA = { Authorization: `Bearer ${MOCK_TOKEN_USER_A}` };

describe('GET /collection/statistics over HTTP (e2e, mocked Prisma)', () => {
  let app: INestApplication<App>;
  const prisma = { $queryRaw: jest.fn() };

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
    prisma.$queryRaw.mockReset();
    prisma.$queryRaw
      .mockResolvedValueOnce([
        {
          rarity: 'Rare',
          copies: 4n,
          distinct_cards: 1n,
          references: 2n,
          duplicates: 2n,
        },
        {
          rarity: null,
          copies: 1n,
          distinct_cards: 1n,
          references: 1n,
          duplicates: 0n,
        },
      ])
      .mockResolvedValueOnce([
        {
          set_id: 'swsh3',
          set_name: 'Darkness Ablaze',
          base_done: 1n,
          base_total: 1n,
          secret_done: 0n,
          secret_total: 0n,
        },
      ]);
  });

  it('answers 401 without a token', async () => {
    const response = await request(app.getHttpServer()).get(
      '/collection/statistics',
    );

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('answers the CollectionStatistics of the contract, as plain JSON numbers', async () => {
    const response = await request(app.getHttpServer())
      .get('/collection/statistics')
      .set(asA);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      copies: 5,
      distinctCards: 2,
      references: 3,
      duplicates: 2,
      byRarity: [
        { rarity: 'Rare', copies: 4, distinctCards: 1 },
        { rarity: null, copies: 1, distinctCards: 1 },
      ],
      sets: [
        {
          setId: 'swsh3',
          setName: 'Darkness Ablaze',
          base: { completed: 1, total: 1, acquired: 1, target: 1, missing: 0 },
          secret: null,
        },
      ],
    });
  });

  it('answers coherent zeros for an empty collection', async () => {
    prisma.$queryRaw.mockReset();
    prisma.$queryRaw.mockResolvedValue([]);

    const response = await request(app.getHttpServer())
      .get('/collection/statistics')
      .set(asA);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      copies: 0,
      distinctCards: 0,
      references: 0,
      duplicates: 0,
      byRarity: [],
      sets: [],
    });
  });

  it('accepts the three filters together', async () => {
    const response = await request(app.getHttpServer())
      .get('/collection/statistics?setId=swsh3&rarity=Rare&finish=holo')
      .set(asA);

    expect(response.status).toBe(200);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('keeps the personal set free of any official completion', async () => {
    const response = await request(app.getHttpServer())
      .get('/collection/statistics?setId=personal')
      .set(asA);

    expect(response.status).toBe(200);
    expect(response.body.sets).toEqual([]);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it.each([
    '/collection/statistics?finish=promo',
    '/collection/statistics?finish=',
    '/collection/statistics?setId=a&setId=b',
    '/collection/statistics?rarity=',
    '/collection/statistics?userId=someone-else',
    '/collection/statistics?page=1',
  ])('answers 400 VALIDATION_FAILED to %s', async (path) => {
    const response = await request(app.getHttpServer()).get(path).set(asA);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
});
