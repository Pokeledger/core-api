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
  MOCK_USER_A_ID,
  MOCK_USER_B_ID,
} from '../src/auth-guard/mock-session.lookup';
import { PrismaService } from '../src/prisma/prisma.service';

const CARD = { id: 'swsh3-136', name: 'Eevee', setId: 'swsh3' };
// Ce que la base rend pour une carte officielle active, disponibilite inconnue.
const CATALOG_CARD = {
  id: CARD.id,
  ownerId: null,
  status: 'active',
  hasNormal: null,
  hasHolo: null,
  hasReverse: null,
};
const asA = { Authorization: `Bearer ${MOCK_TOKEN_USER_A}` };
const asB = { Authorization: `Bearer ${MOCK_TOKEN_USER_B}` };

describe('Inventory and binders over HTTP (e2e, mocked Prisma)', () => {
  let app: INestApplication<App>;
  const prisma = {
    card: { findUnique: jest.fn(), findFirst: jest.fn(), create: jest.fn() },
    item: {
      upsert: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      updateMany: jest.fn(),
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

  // L'application est creee une seule fois (rapide) ; les doublures Prisma sont
  // remises a zero avant chaque test.
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(CatalogVerifier)
      .useClass(StubCatalogVerifier)
      .compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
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
    prisma.card.findUnique.mockResolvedValue(CATALOG_CARD);
    prisma.item.findMany.mockResolvedValue([]);
    prisma.item.count.mockResolvedValue(0);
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

    describe('item photos', () => {
      const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lFcAAAAASUVORK5CYII=',
        'base64',
      );

      it('requires a session and writes only the authenticated user item', async () => {
        await request(app.getHttpServer())
          .put('/collection/items/5/photo')
          .attach('photo', png, {
            filename: 'photo.png',
            contentType: 'image/png',
          })
          .expect(401);
        prisma.item.updateMany.mockResolvedValue({ count: 1 });
        await request(app.getHttpServer())
          .put('/collection/items/5/photo')
          .set(asA)
          .attach('photo', png, {
            filename: 'photo.png',
            contentType: 'image/png',
          })
          .expect(200, { updated: true });
        expect(prisma.item.updateMany).toHaveBeenCalledWith({
          where: { id: 5, userId: MOCK_USER_A_ID },
          data: { imageScanned: new Uint8Array(png) },
        });
      });

      it('returns the original image with private headers', async () => {
        prisma.item.findFirst.mockResolvedValue({ imageScanned: png });
        const response = await request(app.getHttpServer())
          .get('/collection/items/5/photo')
          .set(asA)
          .expect('Content-Type', 'image/png')
          .expect('Cache-Control', 'private, no-store')
          .expect(200);
        expect(response.body).toEqual(png);
        expect(prisma.item.findFirst).toHaveBeenCalledWith({
          where: { id: 5, userId: MOCK_USER_A_ID },
          select: { imageScanned: true },
        });
      });

      it('accepts a photo exactly at the size limit', async () => {
        const image = Buffer.alloc(5 * 1024 * 1024);
        png.copy(image);
        prisma.item.updateMany.mockResolvedValue({ count: 1 });
        await request(app.getHttpServer())
          .put('/collection/items/5/photo')
          .set(asA)
          .attach('photo', image, {
            filename: 'photo.png',
            contentType: 'image/png',
          })
          .expect(200);
      });

      it('does not expose or modify another user photo', async () => {
        prisma.item.findFirst.mockResolvedValue(null);
        prisma.item.updateMany.mockResolvedValue({ count: 0 });
        await request(app.getHttpServer())
          .get('/collection/items/5/photo')
          .set(asB)
          .expect(404);
        await request(app.getHttpServer())
          .delete('/collection/items/5/photo')
          .set(asB)
          .expect(404);
        await request(app.getHttpServer())
          .put('/collection/items/5/photo')
          .set(asB)
          .attach('photo', png, {
            filename: 'photo.png',
            contentType: 'image/png',
          })
          .expect(404);
        expect(prisma.item.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({ where: { id: 5, userId: MOCK_USER_B_ID } }),
        );
      });

      it('rejects missing, invalid, mislabeled and oversized photos', async () => {
        await request(app.getHttpServer())
          .put('/collection/items/5/photo')
          .set(asA)
          .expect(400);
        await request(app.getHttpServer())
          .put('/collection/items/5/photo')
          .set(asA)
          .attach('photo', Buffer.from('not an image'), {
            filename: 'x.png',
            contentType: 'image/png',
          })
          .expect(400);
        await request(app.getHttpServer())
          .put('/collection/items/5/photo')
          .set(asA)
          .attach('photo', png, {
            filename: 'x.jpg',
            contentType: 'image/jpeg',
          })
          .expect(400);
        await request(app.getHttpServer())
          .put('/collection/items/5/photo')
          .set(asA)
          .attach('photo', Buffer.alloc(5 * 1024 * 1024 + 1), {
            filename: 'x.png',
            contentType: 'image/png',
          })
          .expect(413);
        expect(prisma.item.updateMany).not.toHaveBeenCalled();
      });

      it('clears a photo and returns 404 when no photo exists', async () => {
        prisma.item.updateMany.mockResolvedValue({ count: 1 });
        prisma.item.findFirst.mockResolvedValue({ imageScanned: null });
        await request(app.getHttpServer())
          .delete('/collection/items/5/photo')
          .set(asA)
          .expect(200, { deleted: true });
        await request(app.getHttpServer())
          .get('/collection/items/5/photo')
          .set(asA)
          .expect(404);
        expect(prisma.item.updateMany).toHaveBeenCalledWith({
          where: { id: 5, userId: MOCK_USER_A_ID },
          data: { imageScanned: null },
        });
      });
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

  describe('common error format', () => {
    it('answers { statusCode, code, message } for a validation error', async () => {
      const response = await request(app.getHttpServer())
        .post('/collection/items')
        .set(asA)
        .send({ cardId: CARD.id, finish: 'promo', quantity: 1 })
        .expect(400);

      expect(response.body).toEqual({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: expect.stringContaining('finish must be one of'),
      });
    });

    it('answers NOT_FOUND for a missing resource and for an unknown route', async () => {
      prisma.item.deleteMany.mockResolvedValue({ count: 0 });
      const http = request(app.getHttpServer());

      const missing = await http
        .delete('/collection/items/5')
        .set(asA)
        .expect(404);
      const route = await http.get('/nope').set(asA).expect(404);

      expect(missing.body).toMatchObject({
        statusCode: 404,
        code: 'NOT_FOUND',
      });
      expect(route.body).toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
    });

    it('hides the cause of an unexpected error behind INTERNAL_ERROR', async () => {
      prisma.item.findMany.mockRejectedValue(new Error('password=hunter2'));

      const response = await request(app.getHttpServer())
        .get('/collection/items')
        .set(asA)
        .expect(500);

      expect(response.body).toEqual({
        statusCode: 500,
        code: 'INTERNAL_ERROR',
        message: 'Internal server error.',
      });
    });
  });

  describe('local cards (RM-CAT-12)', () => {
    const body = {
      name: 'Ma carte maison',
      number: '7',
      setId: 'swsh3',
      finish: 'normal',
      quantity: 2,
    };

    it('answers 401 without a token', async () => {
      await request(app.getHttpServer())
        .post('/collection/items/local')
        .send(body)
        .expect(401);
    });

    it('creates the card for the user behind the token', async () => {
      prisma.card.findFirst.mockResolvedValue(null);
      prisma.card.create.mockResolvedValue({ id: 'local-1' });
      prisma.item.upsert.mockResolvedValue({
        id: 1,
        userId: MOCK_USER_A_ID,
        cardId: 'local-1',
        finish: 'normal',
        quantity: 2,
        scanned: false,
        card: { id: 'local-1', ownerId: MOCK_USER_A_ID, name: body.name },
      });

      const response = await request(app.getHttpServer())
        .post('/collection/items/local')
        .set(asA)
        .send(body)
        .expect(201);

      expect(response.body).toMatchObject({ quantity: 2, doubles: 1 });
      expect(prisma.card.create.mock.calls[0][0].data.ownerId).toBe(
        MOCK_USER_A_ID,
      );
    });

    it('answers 400 without a setId, and 400 for an owner sent by the client', async () => {
      const http = request(app.getHttpServer());

      await http
        .post('/collection/items/local')
        .set(asA)
        .send({ ...body, setId: undefined })
        .expect(400);
      await http
        .post('/collection/items/local')
        .set(asA)
        .send({ ...body, ownerId: MOCK_USER_B_ID })
        .expect(400);

      expect(prisma.card.create).not.toHaveBeenCalled();
    });
  });
});
