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
import {
  CatalogVerifier,
  StubCatalogVerifier,
} from '../src/collection/catalog-verifier';
import {
  CATALOG_QUEUE_EVENTS_TOKEN,
  CATALOG_QUEUE_TOKEN,
} from '../src/catalog/catalog-queue.service';
import { PrismaService } from '../src/prisma/prisma.service';

const asA = { Authorization: `Bearer ${MOCK_TOKEN_USER_A}` };
const asB = { Authorization: `Bearer ${MOCK_TOKEN_USER_B}` };

function eventRow(id: number, over: Record<string, unknown> = {}) {
  return {
    id,
    userId: MOCK_USER_A_ID,
    type: 'acquisition',
    occurredAt: new Date(`2026-11-10T14:22:0${id}.000Z`),
    cardId: 'sv3pt5-133',
    finish: 'holo',
    previousFinish: null,
    quantityDelta: 2,
    scanned: false,
    summary: null,
    card: {
      id: 'sv3pt5-133',
      name: 'Eevee',
      collectionNumber: '133',
      set: { name: '151' },
    },
    ...over,
  };
}

// Lecture de l'historique par HTTP, comme l'application Android (docs/api/history.md).
describe('History over HTTP (e2e, mocked Prisma)', () => {
  let app: INestApplication<App>;
  const prisma = {
    movementEvent: { findMany: jest.fn() },
    importEvent: { findMany: jest.fn() },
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
    prisma.movementEvent.findMany.mockReset();
    prisma.movementEvent.findMany.mockResolvedValue([]);
    prisma.importEvent.findMany.mockReset();
    prisma.importEvent.findMany.mockResolvedValue([]);
  });

  it('answers 401 UNAUTHORIZED without a token', async () => {
    const response = await request(app.getHttpServer())
      .get('/history/events')
      .expect(401);

    expect(response.body).toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('answers an empty history with 200 { items: [], nextCursor: null }', async () => {
    const response = await request(app.getHttpServer())
      .get('/history/events')
      .set(asA)
      .expect(200);

    expect(response.body).toEqual({ items: [], nextCursor: null });
  });

  it('answers { items, nextCursor } with the events the Android app reads', async () => {
    prisma.movementEvent.findMany.mockResolvedValue([eventRow(3), eventRow(2)]);

    const response = await request(app.getHttpServer())
      .get('/history/events?limit=1')
      .set(asA)
      .expect(200);

    expect(response.body.items).toEqual([
      {
        id: 3,
        type: 'acquisition',
        occurredAt: '2026-11-10T14:22:03.000Z',
        card: {
          id: 'sv3pt5-133',
          name: 'Eevee',
          setName: '151',
          number: '133',
        },
        finish: 'holo',
        quantityDelta: 2,
        scanned: false,
      },
    ]);
    expect(typeof response.body.nextCursor).toBe('string');
  });

  it('continues from nextCursor without repeating or skipping an event', async () => {
    prisma.movementEvent.findMany.mockResolvedValueOnce([
      eventRow(3),
      eventRow(2),
    ]);
    const first = await request(app.getHttpServer())
      .get('/history/events?limit=1')
      .set(asA)
      .expect(200);

    prisma.movementEvent.findMany.mockResolvedValueOnce([eventRow(2)]);
    const second = await request(app.getHttpServer())
      .get(`/history/events?limit=1&cursor=${first.body.nextCursor}`)
      .set(asA)
      .expect(200);

    expect(second.body.items.map((item: { id: number }) => item.id)).toEqual([
      2,
    ]);
    expect(second.body.nextCursor).toBeNull();
    expect(prisma.movementEvent.findMany.mock.calls[1][0].where.OR).toEqual([
      { occurredAt: { lt: new Date('2026-11-10T14:22:03.000Z') } },
      { occurredAt: new Date('2026-11-10T14:22:03.000Z'), id: { lt: 3 } },
    ]);
  });

  it('answers an import with its summary next to the movements, in one flow', async () => {
    const summary = {
      copiesAdded: 214,
      cardsCreated: 160,
      cardsUpdated: 40,
      unrecognized: 3,
    };
    prisma.movementEvent.findMany.mockResolvedValue([eventRow(2)]);
    prisma.importEvent.findMany.mockResolvedValue([
      {
        id: 3,
        userId: MOCK_USER_A_ID,
        importId: 'b5a41f12-0000-4000-8000-000000000001',
        occurredAt: new Date('2026-11-10T14:22:03.000Z'),
        summary,
      },
    ]);

    const response = await request(app.getHttpServer())
      .get('/history/events')
      .set(asA)
      .expect(200);

    expect(
      response.body.items.map((item: { id: number; type: string }) => [
        item.id,
        item.type,
      ]),
    ).toEqual([
      [3, 'import'],
      [2, 'acquisition'],
    ]);
    expect(response.body.items[0]).toEqual({
      id: 3,
      type: 'import',
      occurredAt: '2026-11-10T14:22:03.000Z',
      summary,
    });
  });

  it('only reads the events of the account behind the token', async () => {
    await request(app.getHttpServer())
      .get('/history/events')
      .set(asB)
      .expect(200);

    expect(prisma.movementEvent.findMany.mock.calls[0][0].where).toMatchObject({
      userId: MOCK_USER_B_ID,
    });
  });

  it('filters by type and order', async () => {
    await request(app.getHttpServer())
      .get('/history/events?type=removal&order=asc')
      .set(asA)
      .expect(200);

    expect(prisma.movementEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ type: 'removal' }),
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      }),
    );
  });

  it.each(['limit=0', 'limit=51', 'type=RETRAIT', 'order=up', 'page=2'])(
    'answers 400 INVALID_QUERY for ?%s, without reading the database',
    async (query) => {
      const response = await request(app.getHttpServer())
        .get(`/history/events?${query}`)
        .set(asA)
        .expect(400);

      expect(response.body).toMatchObject({
        statusCode: 400,
        code: 'INVALID_QUERY',
      });
      expect(prisma.movementEvent.findMany).not.toHaveBeenCalled();
    },
  );

  it('answers 400 INVALID_CURSOR for an empty cursor (?cursor=)', async () => {
    const response = await request(app.getHttpServer())
      .get('/history/events?cursor=')
      .set(asA)
      .expect(400);

    expect(response.body).toMatchObject({ code: 'INVALID_CURSOR' });
  });

  it('answers 400 INVALID_CURSOR for an unreadable cursor', async () => {
    const response = await request(app.getHttpServer())
      .get('/history/events?cursor=***')
      .set(asA)
      .expect(400);

    expect(response.body).toMatchObject({ code: 'INVALID_CURSOR' });
    expect(prisma.movementEvent.findMany).not.toHaveBeenCalled();
  });

  it.each(['post', 'put', 'patch', 'delete'] as const)(
    'has no route to write, restore or delete an event (RM-HIS-06): %s',
    async (method) => {
      const response = await request(app.getHttpServer())
        [method]('/history/events')
        .set(asA);

      expect(response.status).toBe(404);
    },
  );
});
