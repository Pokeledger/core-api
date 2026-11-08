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

const CARD = { id: 'swsh3-136', name: 'Eevee', setId: 'swsh3' };
const asA = { Authorization: `Bearer ${MOCK_TOKEN_USER_A}` };
const asB = { Authorization: `Bearer ${MOCK_TOKEN_USER_B}` };

describe('Inventory and binders over HTTP (e2e, mocked Prisma)', () => {
  let app: INestApplication<App>;
  const prisma = {
    card: { findUnique: jest.fn() },
    item: {
      upsert: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      count: jest.fn(),
      deleteMany: jest.fn(),
    },
    binder: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    binderCard: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      aggregate: jest.fn(),
      create: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    for (const model of [
      prisma.card,
      prisma.item,
      prisma.binder,
      prisma.binderCard,
    ]) {
      for (const method of Object.values(model)) method.mockReset();
    }
    prisma.$transaction.mockReset();
    prisma.$transaction.mockImplementation((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (tx: typeof prisma) => unknown)(prisma)
        : Promise.all(arg as Promise<unknown>[]),
    );
    prisma.card.findUnique.mockResolvedValue({ id: CARD.id });
    prisma.item.findMany.mockResolvedValue([]);
    prisma.item.count.mockResolvedValue(0);

    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  describe('session protection', () => {
    it.each([
      ['GET', '/collection/items'],
      ['POST', '/collection/items'],
      ['GET', '/binders'],
      ['DELETE', '/binders/1'],
    ])('answers 401 to %s %s without a token', async (method, path) => {
      const response = await request(app.getHttpServer())[
        method.toLowerCase() as 'get' | 'post' | 'delete'
      ](path);

      expect(response.status).toBe(401);
      expect(response.body).toMatchObject({ code: 'UNAUTHORIZED' });
    });

    it('answers the same 401 to an unknown token', async () => {
      const response = await request(app.getHttpServer())
        .get('/collection/items')
        .set('Authorization', 'Bearer not-a-known-token-0000');

      expect(response.status).toBe(401);
    });

    it('keeps the liveness route public', async () => {
      await request(app.getHttpServer()).get('/health/live').expect(200);
    });

    it('no longer exposes a route that takes the user id in the URL', async () => {
      await request(app.getHttpServer())
        .get(`/${MOCK_USER_A_ID}/binder`)
        .set(asA)
        .expect(404);
    });
  });

  describe('account isolation (RM-SEC-02, scenario S9)', () => {
    it('lists only the rows of the user behind the token', async () => {
      await request(app.getHttpServer())
        .get('/collection/items')
        .set(asA)
        .expect(200);
      await request(app.getHttpServer())
        .get('/collection/items')
        .set(asB)
        .expect(200);

      expect(prisma.item.findMany.mock.calls[0][0].where.userId).toBe(
        MOCK_USER_A_ID,
      );
      expect(prisma.item.findMany.mock.calls[1][0].where.userId).toBe(
        MOCK_USER_B_ID,
      );
    });

    it('rejects a user id sent in the body instead of trusting it', async () => {
      await request(app.getHttpServer())
        .post('/collection/items')
        .set(asA)
        .send({
          cardId: CARD.id,
          finish: 'holo',
          quantity: 1,
          userId: MOCK_USER_B_ID,
        })
        .expect(400);

      expect(prisma.item.upsert).not.toHaveBeenCalled();
    });

    it("answers 404 and deletes nothing for another user's item", async () => {
      prisma.item.deleteMany.mockResolvedValue({ count: 0 });

      await request(app.getHttpServer())
        .delete('/collection/items/5')
        .set(asB)
        .expect(404);

      expect(prisma.item.deleteMany).toHaveBeenCalledWith({
        where: { id: 5, userId: MOCK_USER_B_ID },
      });
    });

    it("answers 404 for another user's binder, on every binder route", async () => {
      prisma.binder.findFirst.mockResolvedValue(null);
      prisma.binder.updateMany.mockResolvedValue({ count: 0 });
      prisma.binder.deleteMany.mockResolvedValue({ count: 0 });
      const http = request(app.getHttpServer());

      await http.get('/binders/9').set(asB).expect(404);
      await http.get('/binders/9/items').set(asB).expect(404);
      await http
        .post('/binders/9/items')
        .set(asB)
        .send({ itemId: 1 })
        .expect(404);
      await http
        .put('/binders/9/items/1')
        .set(asB)
        .send({ position: 0 })
        .expect(404);
      await http.delete('/binders/9/items/1').set(asB).expect(404);
      await http.put('/binders/9').set(asB).send({ name: 'x' }).expect(404);
      await http.delete('/binders/9').set(asB).expect(404);

      expect(prisma.binderCard.create).not.toHaveBeenCalled();
    });
  });

  describe('adding to the inventory', () => {
    it('adds a card and returns the quantity with its doubles', async () => {
      prisma.item.upsert.mockResolvedValue({
        id: 1,
        userId: MOCK_USER_A_ID,
        cardId: CARD.id,
        finish: 'holo',
        quantity: 2,
        scanned: false,
        card: CARD,
      });

      const response = await request(app.getHttpServer())
        .post('/collection/items')
        .set(asA)
        .send({ cardId: CARD.id, finish: 'holo', quantity: 2 })
        .expect(201);

      expect(response.body).toMatchObject({
        finish: 'holo',
        quantity: 2,
        doubles: 1,
      });
      expect(prisma.item.upsert.mock.calls[0][0].create.userId).toBe(
        MOCK_USER_A_ID,
      );
    });

    it.each([
      ['an unknown finish (promo)', { finish: 'promo', quantity: 1 }],
      ['the old four-finish name', { finish: 'holographique', quantity: 1 }],
      ['a zero quantity', { finish: 'normal', quantity: 0 }],
      ['a decimal quantity', { finish: 'normal', quantity: 1.5 }],
    ])('answers 400 for %s and writes nothing', async (_label, fields) => {
      await request(app.getHttpServer())
        .post('/collection/items')
        .set(asA)
        .send({ cardId: CARD.id, ...fields })
        .expect(400);

      expect(prisma.item.upsert).not.toHaveBeenCalled();
    });

    it('answers 404 for a card that catalog-sync cannot confirm', async () => {
      prisma.card.findUnique.mockResolvedValue(null);

      await request(app.getHttpServer())
        .post('/collection/items')
        .set(asA)
        .send({ cardId: 'nope-1', finish: 'normal', quantity: 1 })
        .expect(404);

      expect(prisma.item.upsert).not.toHaveBeenCalled();
    });
  });

  describe('listing', () => {
    it('answers 400 for an invalid filter', async () => {
      await request(app.getHttpServer())
        .get('/collection/items?finish=promo')
        .set(asA)
        .expect(400);
      await request(app.getHttpServer())
        .get('/collection/items?pageSize=101')
        .set(asA)
        .expect(400);
    });

    it('answers the page envelope', async () => {
      prisma.item.count.mockResolvedValue(45);

      const response = await request(app.getHttpServer())
        .get('/collection/items?page=2&pageSize=10&doublesOnly=true')
        .set(asA)
        .expect(200);

      expect(response.body).toMatchObject({
        page: 2,
        pageSize: 10,
        total: 45,
        data: [],
      });
    });
  });

  describe('binders never carry a quantity (RM-BND-10)', () => {
    it('refuses a quantity in the link body', async () => {
      await request(app.getHttpServer())
        .post('/binders/1/items')
        .set(asA)
        .send({ itemId: 1, quantity: 3 })
        .expect(400);
    });

    it('links an item of the same user and leaves the quantity alone', async () => {
      prisma.binder.findFirst.mockResolvedValue({ id: 1 });
      prisma.item.findFirst.mockResolvedValue({ id: 4 });
      prisma.binderCard.findFirst.mockResolvedValue(null);
      prisma.binderCard.aggregate.mockResolvedValue({
        _max: { position: null },
      });
      prisma.binderCard.create.mockResolvedValue({
        id: 1,
        binderId: 1,
        itemId: 4,
        position: 0,
      });

      await request(app.getHttpServer())
        .post('/binders/1/items')
        .set(asA)
        .send({ itemId: 4 })
        .expect(201);

      expect(prisma.item.upsert).not.toHaveBeenCalled();
      expect(prisma.binderCard.create).toHaveBeenCalledWith({
        data: { binderId: 1, itemId: 4, position: 0 },
      });
    });
  });
});
