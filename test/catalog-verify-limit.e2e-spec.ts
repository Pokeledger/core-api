import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import {
  MOCK_TOKEN_USER_A,
  MOCK_TOKEN_USER_B,
} from '../src/auth-guard/mock-session.lookup';
import { PrismaService } from '../src/prisma/prisma.service';
import { CatalogVerifier } from '../src/collection/catalog-verifier';
import {
  CatalogVerifyRateLimiter,
  MemoryWindowCounter,
} from '../src/collection/catalog-verify-rate-limiter';
import {
  CATALOG_QUEUE_EVENTS_TOKEN,
  CATALOG_QUEUE_TOKEN,
} from '../src/catalog/catalog-queue.service';

const asA = { Authorization: `Bearer ${MOCK_TOKEN_USER_A}` };
const asB = { Authorization: `Bearer ${MOCK_TOKEN_USER_B}` };
const MAX = 2;
const PRECISE = { setId: 'swsh3', name: 'Eevee', number: '136' };
const LOCAL = {
  name: 'Ma carte maison',
  number: '7',
  setId: 'swsh3',
  finish: 'normal',
  quantity: 1,
};
const UNKNOWN_CARD = { cardId: 'nope-1', finish: 'normal', quantity: 1 };

describe('Catalog verification limit over HTTP (e2e, mocked Prisma and verifier)', () => {
  let app: INestApplication<App>;
  const verifyCard = jest.fn();
  const verifyCardByCriteria = jest.fn();
  const prisma = {
    card: { findUnique: jest.fn(), findFirst: jest.fn(), findMany: jest.fn() },
    $queryRaw: jest.fn(),
    $transaction: jest.fn(),
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(CatalogVerifier)
      .useValue({ verifyCard, verifyCardByCriteria })
      .overrideProvider(CatalogVerifyRateLimiter)
      .useValue(new CatalogVerifyRateLimiter(new MemoryWindowCounter(), MAX))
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
    verifyCard.mockReset().mockResolvedValue({ status: 'absent' });
    verifyCardByCriteria.mockReset().mockResolvedValue({ status: 'absent' });
    prisma.card.findUnique.mockReset().mockResolvedValue(null);
    prisma.card.findFirst.mockReset().mockResolvedValue(null);
    prisma.card.findMany.mockReset().mockResolvedValue([]);
    prisma.$queryRaw.mockReset().mockResolvedValue([]);
    prisma.$transaction.mockReset();
  });

  it('GET /catalog/cards: the precise search answers 429 with Retry-After, then not asking catalog-sync', async () => {
    verifyCardByCriteria.mockClear();
    for (let i = 0; i < MAX; i += 1) {
      await request(app.getHttpServer())
        .get('/catalog/cards')
        .set(asB)
        .query(PRECISE)
        .expect(200);
    }

    const response = await request(app.getHttpServer())
      .get('/catalog/cards')
      .set(asB)
      .query(PRECISE)
      .expect(429);

    expect(response.body).toEqual({
      statusCode: 429,
      code: 'TOO_MANY_REQUESTS',
      message: 'Too many catalog verifications, try again later',
    });
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(response.headers['retry-after'])).toBeLessThanOrEqual(60);
    expect(verifyCardByCriteria).toHaveBeenCalledTimes(MAX);
  });

  it('POST /collection/items and /local share the count of the account and answer 429', async () => {
    await request(app.getHttpServer())
      .post('/collection/items')
      .set(asA)
      .send(UNKNOWN_CARD)
      .expect(404);
    await request(app.getHttpServer())
      .post('/collection/items')
      .set(asA)
      .send(UNKNOWN_CARD)
      .expect(404);

    const add = await request(app.getHttpServer())
      .post('/collection/items')
      .set(asA)
      .send(UNKNOWN_CARD)
      .expect(429);
    const local = await request(app.getHttpServer())
      .post('/collection/items/local')
      .set(asA)
      .send(LOCAL)
      .expect(429);

    expect(add.body.code).toBe('TOO_MANY_REQUESTS');
    expect(local.headers['retry-after']).toBeDefined();
    expect(verifyCard).toHaveBeenCalledTimes(MAX);
    expect(verifyCardByCriteria).not.toHaveBeenCalled();
  });
});
