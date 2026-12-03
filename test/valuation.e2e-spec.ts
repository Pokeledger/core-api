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
  MOCK_TOKEN_USER_B,
} from '../src/auth-guard/mock-session.lookup';
import { Prisma } from '../src/generated/prisma/client';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  CATALOG_QUEUE_EVENTS_TOKEN,
  CATALOG_QUEUE_TOKEN,
} from '../src/catalog/catalog-queue.service';

const asA = { Authorization: `Bearer ${MOCK_TOKEN_USER_A}` };
const asB = { Authorization: `Bearer ${MOCK_TOKEN_USER_B}` };

// Cles JSON attendues par le frontend (ValuationApi.kt : CollectionValuationDto,
// ValuedPossessionDto, ReferencePriceDto).
const DTO_KEYS = ['currency', 'estimatedAt', 'total', 'items'];
const ITEM_KEYS = [
  'id',
  'cardId',
  'name',
  'setName',
  'number',
  'finish',
  'quantity',
  'price',
  'missingReason',
];
const PRICE_KEYS = [
  'amount',
  'source',
  'referencedAt',
  'referencedAtIsReadDate',
];

describe('GET /collection/valuation over HTTP (e2e, mocked Prisma)', () => {
  let app: INestApplication<App>;
  const prisma = { item: { findMany: jest.fn() } };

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

  beforeEach(() => prisma.item.findMany.mockReset());

  it('refuses a request without session', async () => {
    await request(app.getHttpServer()).get('/collection/valuation').expect(401);
    expect(prisma.item.findMany).not.toHaveBeenCalled();
  });

  it('answers the frontend snapshot, priced and unpriced, with exact decimal strings', async () => {
    prisma.item.findMany.mockResolvedValue([
      {
        id: 1,
        cardId: 'swsh3-136',
        finish: 'holo',
        quantity: 2,
        card: {
          name: 'Eevee',
          collectionNumber: '136',
          set: { name: 'Darkness Ablaze' },
          prices: [
            {
              finish: 'holo',
              amount: new Prisma.Decimal('4.5'),
              currency: 'USD',
              source: 'TCGplayer',
              referencedAt: new Date('2026-11-08T10:20:36.190Z'),
              referencedAtIsReadDate: false,
            },
          ],
        },
      },
      {
        id: 2,
        cardId: 'local-1',
        finish: 'normal',
        quantity: 1,
        card: {
          name: 'Carte perso',
          collectionNumber: null,
          set: null,
          prices: [],
        },
      },
    ]);

    const response = await request(app.getHttpServer())
      .get('/collection/valuation')
      .set(asA)
      .set('Cache-Control', 'no-cache')
      .expect(200);

    expect(response.headers['cache-control']).toBe('private, no-store');
    const body = response.body as Record<string, unknown> & {
      items: Record<string, unknown>[];
    };
    expect(Object.keys(body).every((key) => DTO_KEYS.includes(key))).toBe(true);
    expect(body).toMatchObject({ currency: 'USD', total: '9.00' });
    expect(new Date(body.estimatedAt as string).toISOString()).toBe(
      body.estimatedAt,
    );
    for (const item of body.items) {
      expect(Object.keys(item).every((key) => ITEM_KEYS.includes(key))).toBe(
        true,
      );
    }
    expect(body.items[0]).toEqual({
      id: '1',
      cardId: 'swsh3-136',
      name: 'Eevee',
      setName: 'Darkness Ablaze',
      number: '136',
      finish: 'holo',
      quantity: 2,
      price: {
        amount: '4.50',
        source: 'TCGplayer',
        referencedAt: '2026-11-08T10:20:36.190Z',
        referencedAtIsReadDate: false,
      },
    });
    expect(Object.keys(body.items[0].price as object).sort()).toEqual(
      [...PRICE_KEYS].sort(),
    );
    expect(body.items[1]).toEqual({
      id: '2',
      cardId: 'local-1',
      name: 'Carte perso',
      finish: 'normal',
      quantity: 1,
      missingReason: 'unknown',
    });
  });

  it('answers an empty collection with no total (never an error)', async () => {
    prisma.item.findMany.mockResolvedValue([]);
    const response = await request(app.getHttpServer())
      .get('/collection/valuation')
      .set(asB)
      .expect(200);
    expect(response.body).toMatchObject({
      currency: 'USD',
      total: null,
      items: [],
    });
  });

  it('never takes the user from the URL or the query', async () => {
    prisma.item.findMany.mockResolvedValue([]);
    await request(app.getHttpServer())
      .get('/collection/valuation?userId=someone-else')
      .set(asA)
      .expect(200);
    const where = (
      prisma.item.findMany.mock.calls[0] as [{ where: { userId: string } }]
    )[0].where;
    expect(where.userId).not.toBe('someone-else');
  });

  it('answers a database failure as a server error, not as an empty collection', async () => {
    prisma.item.findMany.mockRejectedValue(new Error('database down'));
    await request(app.getHttpServer())
      .get('/collection/valuation')
      .set(asA)
      .expect(500);
  });
});
