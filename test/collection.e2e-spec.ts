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
import {
  CATALOG_QUEUE_EVENTS_TOKEN,
  CATALOG_QUEUE_TOKEN,
} from '../src/catalog/catalog-queue.service';

const CARD = {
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
  hasNormal: null,
  hasHolo: null,
  hasReverse: null,
  status: 'active',
  updatedAt: new Date('2026-11-04T10:00:00.000Z'),
};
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
      update: jest.fn(),
      updateMany: jest.fn(),
      findUnique: jest.fn(),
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
      deleteMany: jest.fn(),
    },
    movementEvent: { create: jest.fn(), findMany: jest.fn() },
    $transaction: jest.fn(),
    $executeRaw: jest.fn(),
  };

  // L'application est creee une seule fois (rapide) ; les doublures Prisma sont
  // remises a zero avant chaque test.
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
      prisma.card,
      prisma.item,
      prisma.binder,
      prisma.binderCard,
      prisma.movementEvent,
    ]) {
      for (const method of Object.values(model)) method.mockReset();
    }
    prisma.$executeRaw.mockReset();
    prisma.$transaction.mockReset();
    prisma.$transaction.mockImplementation((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (tx: typeof prisma) => unknown)(prisma)
        : Promise.all(arg as Promise<unknown>[]),
    );
    prisma.card.findUnique.mockResolvedValue(CATALOG_CARD);
    prisma.item.findMany.mockResolvedValue([]);
    prisma.item.count.mockResolvedValue(0);
    prisma.movementEvent.create.mockResolvedValue({ id: 1 });
  });

  describe('possession cover', () => {
    it('returns the selected possession without requiring a request body', async () => {
      prisma.item.findFirst.mockResolvedValue({ cardId: CARD.id });
      prisma.item.update.mockResolvedValue({
        id: 1,
        card: CARD,
        finish: 'holo',
        quantity: 2,
        scanned: false,
        cover: true,
      });
      const result = await request(app.getHttpServer())
        .put('/collection/items/1/cover')
        .set(asA)
        .expect(200);
      expect(result.body).toMatchObject({
        id: '1',
        finish: 'holo',
        cover: true,
      });
    });

    it('refuses an unauthenticated request and hides foreign possessions', async () => {
      prisma.item.findFirst.mockResolvedValue(null);
      const http = request(app.getHttpServer());
      await http.put('/collection/items/1/cover').expect(401);
      const result = await http
        .put('/collection/items/1/cover')
        .set(asB)
        .expect(404);
      expect(result.body).toMatchObject({ code: 'ITEM_NOT_FOUND' });
      expect(prisma.item.updateMany).not.toHaveBeenCalled();
    });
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
      const jpeg = Buffer.from([255, 216, 255, 224, 0, 16, 74, 70, 73, 70]);
      const webp = Buffer.concat([
        Buffer.from('RIFF'),
        Buffer.from([4, 0, 0, 0]),
        Buffer.from('WEBPVP8 '),
      ]);
      const PHOTO_DATE = new Date('2026-11-19T12:00:00.000Z');
      const possession = (photoUpdatedAt: Date | null) => ({
        id: 5,
        card: CARD,
        finish: 'normal',
        quantity: 2,
        scanned: false,
        cover: false,
        photoUpdatedAt,
      });
      const part = (buffer: Buffer, contentType: string) =>
        ['image', buffer, { filename: 'photo', contentType }] as const;
      const savedEnv = process.env.CORE_PUBLIC_URL;

      beforeAll(() => {
        // Le chemin relatif ne depend pas de ce reglage : on le retire.
        delete process.env.CORE_PUBLIC_URL;
      });
      afterAll(() => {
        if (savedEnv !== undefined) process.env.CORE_PUBLIC_URL = savedEnv;
      });

      it('requires a session', async () => {
        await request(app.getHttpServer())
          .put('/collection/items/5/photo')
          .attach(...part(png, 'image/png'))
          .expect(401);
        await request(app.getHttpServer())
          .delete('/collection/items/5/photo')
          .expect(401);
        expect(prisma.item.updateMany).not.toHaveBeenCalled();
      });

      it.each([
        ['image/png', png],
        ['image/jpeg', jpeg],
        ['image/webp', webp],
      ])(
        'stores a %s photo and returns the whole possession with its photoUrl',
        async (contentType, bytes) => {
          prisma.item.updateMany.mockResolvedValue({ count: 1 });
          prisma.item.findFirst.mockResolvedValue(possession(PHOTO_DATE));
          const response = await request(app.getHttpServer())
            .put('/collection/items/5/photo')
            .set(asA)
            .attach(...part(bytes, contentType))
            .expect(200);
          expect(response.body).toEqual({
            id: '5',
            card: expect.objectContaining({ id: 'swsh3-136' }),
            finish: 'normal',
            quantity: 2,
            duplicates: 1,
            scanned: false,
            cover: false,
            photoUrl: `collection/items/5/photo?v=${PHOTO_DATE.getTime()}`,
          });
          expect(prisma.item.updateMany).toHaveBeenCalledWith({
            where: { id: 5, userId: MOCK_USER_A_ID },
            data: {
              imageScanned: new Uint8Array(bytes),
              photoUpdatedAt: expect.any(Date),
            },
          });
        },
      );

      it('keeps the old PUT /:id upload with its { updated: true } answer', async () => {
        prisma.item.updateMany.mockResolvedValue({ count: 1 });
        prisma.item.findFirst.mockResolvedValue(possession(PHOTO_DATE));
        await request(app.getHttpServer())
          .put('/collection/items/5')
          .set(asA)
          .attach('photo', png, {
            filename: 'photo.png',
            contentType: 'image/png',
          })
          .expect(200, { updated: true });
      });

      it('returns the original image with private headers', async () => {
        prisma.item.findFirst.mockResolvedValue({ imageScanned: webp });
        const response = await request(app.getHttpServer())
          .get('/collection/items/5/photo?v=123')
          .set(asA)
          .expect('Content-Type', 'image/webp')
          .expect('Cache-Control', 'private, no-store')
          .expect(200);
        expect(response.body).toEqual(webp);
        expect(prisma.item.findFirst).toHaveBeenCalledWith({
          where: { id: 5, userId: MOCK_USER_A_ID },
          select: { imageScanned: true },
        });
      });

      it('accepts a photo exactly at the size limit', async () => {
        const image = Buffer.alloc(5 * 1024 * 1024);
        png.copy(image);
        prisma.item.updateMany.mockResolvedValue({ count: 1 });
        prisma.item.findFirst.mockResolvedValue(possession(PHOTO_DATE));
        await request(app.getHttpServer())
          .put('/collection/items/5/photo')
          .set(asA)
          .attach(...part(image, 'image/png'))
          .expect(200);
      });

      it('does not expose or modify another user photo', async () => {
        prisma.item.findFirst.mockResolvedValue(null);
        prisma.item.updateMany.mockResolvedValue({ count: 0 });
        await request(app.getHttpServer())
          .get('/collection/items/5/photo')
          .set(asB)
          .expect(404);
        const upload = await request(app.getHttpServer())
          .put('/collection/items/5/photo')
          .set(asB)
          .attach(...part(png, 'image/png'))
          .expect(404);
        expect(upload.body).toMatchObject({ code: 'ITEM_NOT_FOUND' });
        await request(app.getHttpServer())
          .delete('/collection/items/5/photo')
          .set(asB)
          .expect(404);
        await request(app.getHttpServer())
          .put('/collection/items/5')
          .set(asB)
          .attach('photo', png, {
            filename: 'photo.png',
            contentType: 'image/png',
          })
          .expect(404);
        for (const call of prisma.item.updateMany.mock.calls) {
          expect(call[0]).toMatchObject({
            where: { id: 5, userId: MOCK_USER_B_ID },
          });
        }
      });

      it('answers 400 when the image part is missing', async () => {
        const response = await request(app.getHttpServer())
          .put('/collection/items/5/photo')
          .set(asA)
          .expect(400);
        expect(response.body).toMatchObject({
          code: 'VALIDATION_FAILED',
          errors: [{ field: 'image', code: 'REQUIRED' }],
        });
        expect(prisma.item.updateMany).not.toHaveBeenCalled();
      });

      it('answers 415 UNSUPPORTED_MEDIA_TYPE for a refused type or a forged content', async () => {
        const gif = Buffer.from('GIF89a-not-allowed');
        const refused = [
          part(gif, 'image/gif'),
          part(Buffer.from('not an image'), 'image/png'),
          part(png, 'image/jpeg'),
          part(jpeg, 'image/webp'),
          part(Buffer.from('RIFF\0\0\0\0WAVEfmt '), 'image/webp'),
        ];
        for (const attachment of refused) {
          const response = await request(app.getHttpServer())
            .put('/collection/items/5/photo')
            .set(asA)
            .attach(...attachment)
            .expect(415);
          expect(response.body).toMatchObject({
            statusCode: 415,
            code: 'UNSUPPORTED_MEDIA_TYPE',
          });
        }
        expect(prisma.item.updateMany).not.toHaveBeenCalled();
      });

      it('answers 413 PHOTO_TOO_LARGE above 5 MiB, even far above', async () => {
        for (const extra of [1, 2048]) {
          const image = Buffer.alloc(5 * 1024 * 1024 + extra);
          png.copy(image);
          const response = await request(app.getHttpServer())
            .put('/collection/items/5/photo')
            .set(asA)
            .attach(...part(image, 'image/png'))
            .expect(413);
          expect(response.body).toMatchObject({
            statusCode: 413,
            code: 'PHOTO_TOO_LARGE',
          });
        }
        expect(prisma.item.updateMany).not.toHaveBeenCalled();
      });

      it('removes a photo and returns the whole possession without photoUrl', async () => {
        prisma.item.updateMany.mockResolvedValue({ count: 1 });
        prisma.item.findFirst.mockResolvedValue(possession(null));
        const response = await request(app.getHttpServer())
          .delete('/collection/items/5/photo')
          .set(asA)
          .expect(200);
        expect(response.body).toMatchObject({
          id: '5',
          quantity: 2,
          photoUrl: null,
        });
        expect(prisma.item.updateMany).toHaveBeenCalledWith({
          where: { id: 5, userId: MOCK_USER_A_ID },
          data: { imageScanned: null, photoUpdatedAt: null },
        });
      });

      it('answers 404 to GET when the photo was removed', async () => {
        prisma.item.findFirst.mockResolvedValue({ imageScanned: null });
        await request(app.getHttpServer())
          .get('/collection/items/5/photo')
          .set(asA)
          .expect(404);
      });

      it('shows photoUrl in the inventory list and none without a photo', async () => {
        prisma.item.count.mockResolvedValue(2);
        prisma.item.findMany.mockResolvedValue([
          possession(PHOTO_DATE),
          { ...possession(null), id: 6 },
        ]);
        const response = await request(app.getHttpServer())
          .get('/collection/items')
          .set(asA)
          .expect(200);
        expect(
          response.body.items.map(
            (item: { photoUrl: string | null }) => item.photoUrl,
          ),
        ).toEqual([`collection/items/5/photo?v=${PHOTO_DATE.getTime()}`, null]);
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
      prisma.item.findFirst.mockResolvedValue(null);

      await request(app.getHttpServer())
        .delete('/collection/items/5')
        .set(asB)
        .expect(404);

      expect(prisma.item.findFirst).toHaveBeenCalledWith({
        where: { id: 5, userId: MOCK_USER_B_ID },
      });
      expect(prisma.item.deleteMany).not.toHaveBeenCalled();
      expect(prisma.movementEvent.create).not.toHaveBeenCalled();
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
    it('adds a card and answers 201 with the possession the Android app reads', async () => {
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

      expect(response.body).toEqual({
        id: '1',
        card: expect.objectContaining({
          id: 'swsh3-136',
          setName: 'Darkness Ablaze',
          number: '136',
          nationalPokedexNumbers: [133],
        }),
        finish: 'holo',
        quantity: 2,
        duplicates: 1,
        photoUrl: null,
        scanned: false,
      });
      expect(prisma.item.upsert.mock.calls[0][0].create.userId).toBe(
        MOCK_USER_A_ID,
      );
    });

    // P2A26E1-201 : un ancien client omet `scanned` ; l'acquisition est alors non scannee.
    it.each([
      ['an old client that omits scanned', {}, false],
      ['a manual add', { scanned: false }, false],
      ['a scanned add', { scanned: true }, true],
    ])(
      'records the acquisition of %s with scanned: %s',
      async (_label, extra, scanned) => {
        prisma.item.upsert.mockResolvedValue({
          id: 1,
          userId: MOCK_USER_A_ID,
          cardId: CARD.id,
          finish: 'holo',
          quantity: 1,
          scanned,
          card: CARD,
        });

        const response = await request(app.getHttpServer())
          .post('/collection/items')
          .set(asA)
          .send({ cardId: CARD.id, finish: 'holo', quantity: 1, ...extra })
          .expect(201);

        expect(response.body.scanned).toBe(scanned);
        expect(prisma.movementEvent.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            userId: MOCK_USER_A_ID,
            type: 'acquisition',
            quantityDelta: 1,
            scanned,
          }),
        });
      },
    );

    it('answers 400 for a non boolean scanned and records nothing', async () => {
      await request(app.getHttpServer())
        .post('/collection/items')
        .set(asA)
        .send({ cardId: CARD.id, finish: 'holo', quantity: 1, scanned: 'yes' })
        .expect(400);
      expect(prisma.movementEvent.create).not.toHaveBeenCalled();
    });

    it('answers 200, not 201, when the quantity is added to an existing possession', async () => {
      prisma.item.upsert.mockResolvedValue({
        id: 1,
        userId: MOCK_USER_A_ID,
        cardId: CARD.id,
        finish: 'holo',
        quantity: 5,
        scanned: false,
        card: CARD,
      });

      const response = await request(app.getHttpServer())
        .post('/collection/items')
        .set(asA)
        .send({ cardId: CARD.id, finish: 'holo', quantity: 3 })
        .expect(200);

      expect(response.body).toMatchObject({ quantity: 5, duplicates: 4 });
    });

    it('answers 409 QUANTITY_OVERFLOW when the total would exceed a 32 bit integer', async () => {
      prisma.item.upsert.mockRejectedValue(
        Object.assign(new Error('out of range'), { code: 'P2020' }),
      );

      await request(app.getHttpServer())
        .post('/collection/items')
        .set(asA)
        .send({ cardId: CARD.id, finish: 'holo', quantity: 2147483647 })
        .expect(409)
        .expect(({ body }) => expect(body.code).toBe('QUANTITY_OVERFLOW'));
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
        .expect(404)
        .expect(({ body }) => expect(body.code).toBe('CARD_NOT_FOUND'));

      expect(prisma.item.upsert).not.toHaveBeenCalled();
    });
  });

  describe('field errors, as the Android app reads them', () => {
    it.each([
      [{ finish: 'holo' }, 'quantity', 'REQUIRED'],
      [{ finish: 'holo', quantity: 'x' }, 'quantity', 'NOT_INTEGER'],
      [{ finish: 'holo', quantity: 1.5 }, 'quantity', 'NOT_INTEGER'],
      [{ finish: 'holo', quantity: 0 }, 'quantity', 'NOT_POSITIVE'],
      [{ finish: 'holo', quantity: 2147483648 }, 'quantity', 'TOO_LARGE'],
      [{ finish: 'promo', quantity: 1 }, 'finish', 'INVALID'],
    ])('POST %j : %s %s', async (fields, field, code) => {
      await request(app.getHttpServer())
        .post('/collection/items')
        .set(asA)
        .send({ cardId: CARD.id, ...fields })
        .expect(400)
        .expect(({ body }) => {
          expect(body.code).toBe('VALIDATION_FAILED');
          expect(body.errors).toEqual([{ field, code }]);
        });
    });

    it('answers cardId REQUIRED or INVALID', async () => {
      const http = request(app.getHttpServer());
      await http
        .post('/collection/items')
        .set(asA)
        .send({ finish: 'holo', quantity: 1 })
        .expect(400)
        .expect(({ body }) =>
          expect(body.errors).toEqual([{ field: 'cardId', code: 'REQUIRED' }]),
        );
      await http
        .post('/collection/items')
        .set(asA)
        .send({ cardId: '  ', finish: 'holo', quantity: 1 })
        .expect(400)
        .expect(({ body }) =>
          expect(body.errors).toEqual([{ field: 'cardId', code: 'INVALID' }]),
        );
    });

    it('answers finish NOT_AVAILABLE when the card has no such finish', async () => {
      prisma.card.findUnique.mockResolvedValue({
        ...CATALOG_CARD,
        hasReverse: false,
      });

      await request(app.getHttpServer())
        .post('/collection/items')
        .set(asA)
        .send({ cardId: CARD.id, finish: 'reverse', quantity: 1 })
        .expect(400)
        .expect(({ body }) =>
          expect(body.errors).toEqual([
            { field: 'finish', code: 'NOT_AVAILABLE' },
          ]),
        );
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
      const response = await request(app.getHttpServer())
        .get('/collection/items?page=2&pageSize=10&doublesOnly=true')
        .set(asA)
        .expect(200);

      expect(response.body).toEqual({
        items: [],
        page: 2,
        pageSize: 10,
        total: 0,
      });
    });
  });

  describe('binder projections and atomic order endpoint', () => {
    const version = { 'X-PokeLedger-Binders-Version': '2' };
    const binder = { id: 9, name: 'My binder', color: '#123ABC', revision: 7 };
    const entry = {
      id: 12,
      position: 0,
      item: { id: 34, finish: 'holo', quantity: 3, card: CARD },
    };
    const otherEntry = {
      id: 13,
      position: 1,
      item: { ...entry.item, id: 35, card: { ...CARD, collectionNumber: '2' } },
    };

    it('keeps the legacy array and returns summaries by opt-in with the card filter', async () => {
      prisma.binder.findMany
        .mockResolvedValueOnce([binder])
        .mockResolvedValueOnce([
          { ...binder, _count: { cards: 2 }, cards: [{ itemId: 34 }] },
        ]);
      const http = request(app.getHttpServer());

      await http.get('/binders').set(asA).expect(200, [binder]);
      await http
        .get('/binders')
        .query({ cardId: CARD.id })
        .set(asA)
        .set(version)
        .expect(200, {
          items: [
            {
              id: '9',
              name: binder.name,
              color: binder.color,
              revision: 7,
              cardCount: 2,
              possessionIds: ['34'],
            },
          ],
        });
    });

    it('changes the read order without changing positions or writing', async () => {
      prisma.binder.findFirst.mockResolvedValue({
        ...binder,
        cards: [entry, otherEntry],
      });
      const http = request(app.getHttpServer());
      const sorted = await http
        .get('/binders/9?sort=number')
        .set(asA)
        .set(version)
        .expect(200);
      const custom = await http
        .get('/binders/9')
        .set(asA)
        .set(version)
        .expect(200);

      expect(sorted.body).toMatchObject({
        color: binder.color,
        sort: 'number',
        entries: [
          { id: '13', position: 2 },
          { id: '12', position: 1, possession: { id: '34', duplicates: 2 } },
        ],
      });
      expect(custom.body).toMatchObject({
        sort: 'custom',
        entries: [{ id: '12' }, { id: '13' }],
      });
      expect(prisma.binder.updateMany).not.toHaveBeenCalled();
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('replaces all positions with one statement and returns the saved detail', async () => {
      prisma.binder.updateMany.mockResolvedValue({ count: 1 });
      prisma.binderCard.findMany.mockResolvedValue([entry, otherEntry]);
      prisma.$executeRaw.mockResolvedValue(2);
      prisma.binder.findFirst.mockResolvedValue({
        ...binder,
        revision: 8,
        cards: [
          { ...entry, position: 1 },
          { ...otherEntry, position: 0 },
        ],
      });
      const response = await request(app.getHttpServer())
        .put('/binders/9/order')
        .set(asA)
        .send({ entryIds: ['13', '12'], expectedRevision: 7 })
        .expect(200);
      expect(response.body).toMatchObject({
        revision: 8,
        entries: [
          { id: '13', position: 1 },
          { id: '12', position: 2 },
        ],
      });
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it.each([
      { entryIds: ['12', '12'], expectedRevision: 7 },
      { entryIds: ['12'], expectedRevision: 7 },
      { entryIds: ['12', '99'], expectedRevision: 7 },
    ])(
      'refuses an invalid order before updating positions (%j)',
      async (body) => {
        prisma.binder.updateMany.mockResolvedValue({ count: 1 });
        prisma.binderCard.findMany.mockResolvedValue([entry, otherEntry]);
        const response = await request(app.getHttpServer())
          .put('/binders/9/order')
          .set(asA)
          .send(body)
          .expect(400);
        expect(response.body).toMatchObject({ code: 'INVALID_ORDER' });
        expect(prisma.$executeRaw).not.toHaveBeenCalled();
      },
    );

    it('distinguishes a stale revision from a binder hidden from the session', async () => {
      prisma.binder.updateMany.mockResolvedValue({ count: 0 });
      prisma.binder.findFirst
        .mockResolvedValueOnce({ id: 9 })
        .mockResolvedValueOnce(null);
      const http = request(app.getHttpServer());
      const body = { entryIds: ['12', '13'], expectedRevision: 6 };
      const stale = await http
        .put('/binders/9/order')
        .set(asA)
        .send(body)
        .expect(409);
      expect(stale.body).toMatchObject({ code: 'REVISION_CONFLICT' });
      await http.put('/binders/9/order').set(asB).send(body).expect(404);
      await http.put('/binders/9/order').send(body).expect(401);
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
    });
  });

  describe('binder writes with expectedRevision (P2A26E1-187)', () => {
    const version = { 'X-PokeLedger-Binders-Version': '2' };
    const detail = {
      id: 9,
      name: 'My binder',
      color: null,
      revision: 8,
      cards: [],
    };

    it('creates a binder: raw row without the header, v2 detail with it', async () => {
      prisma.binder.create.mockResolvedValue({ id: 9, name: 'My binder' });
      prisma.binder.findFirst.mockResolvedValue({ ...detail, revision: 0 });
      const http = request(app.getHttpServer());

      const legacy = await http
        .post('/binders')
        .set(asA)
        .send({ name: 'My binder' })
        .expect(201);
      expect(legacy.body).toEqual({ id: 9, name: 'My binder' });
      const v2 = await http
        .post('/binders')
        .set(asA)
        .set(version)
        .send({ name: 'My binder' })
        .expect(201);
      expect(v2.body).toMatchObject({
        id: '9',
        revision: 0,
        sort: 'custom',
        entries: [],
      });
      await http
        .post('/binders')
        .set(asA)
        .send({ name: 'x', expectedRevision: 0 })
        .expect(400);
    });

    it('PUT accepts expectedRevision, answers 409 when stale, 404 when hidden', async () => {
      const http = request(app.getHttpServer());
      prisma.binder.updateMany.mockResolvedValue({ count: 1 });
      prisma.binder.findFirst.mockResolvedValue(detail);

      const ok = await http
        .put('/binders/9')
        .set(asA)
        .set(version)
        .send({ name: 'Renamed', expectedRevision: 7 })
        .expect(200);
      expect(ok.body).toMatchObject({ id: '9', revision: 8, sort: 'custom' });
      expect(prisma.binder.updateMany).toHaveBeenCalledWith({
        where: { id: 9, userId: MOCK_USER_A_ID, revision: 7 },
        data: { name: 'Renamed' },
      });

      prisma.binder.updateMany.mockResolvedValue({ count: 0 });
      prisma.binder.findFirst.mockResolvedValue({ id: 9 });
      const conflict = await http
        .put('/binders/9')
        .set(asA)
        .send({ name: 'Late', expectedRevision: 1 })
        .expect(409);
      expect(conflict.body).toMatchObject({ code: 'REVISION_CONFLICT' });

      prisma.binder.findFirst.mockResolvedValue(null);
      await http
        .put('/binders/9')
        .set(asB)
        .send({ name: 'Late', expectedRevision: 1 })
        .expect(404);
      await http
        .put('/binders/9')
        .send({ name: 'Late', expectedRevision: 1 })
        .expect(401);
      await http
        .put('/binders/9')
        .set(asA)
        .send({ expectedRevision: 1 })
        .expect(400);
    });

    it('POST items: v2 detail, stale revision accepted (P2A26E1-216), 409 CARD_ALREADY_IN_BINDER without writing', async () => {
      const http = request(app.getHttpServer());
      prisma.binder.updateMany.mockResolvedValue({ count: 1 });
      prisma.binder.findFirst.mockResolvedValue(detail);
      prisma.item.findFirst.mockResolvedValue({ cardId: CARD.id });
      prisma.binderCard.findFirst.mockResolvedValue(null);
      prisma.binderCard.aggregate.mockResolvedValue({
        _max: { position: null },
      });
      prisma.binderCard.create.mockResolvedValue({ id: 1, itemId: 4 });

      const ok = await http
        .post('/binders/9/items')
        .set(asA)
        .set(version)
        .send({ itemId: 4, expectedRevision: 7 })
        .expect(201);
      expect(ok.body).toMatchObject({ id: '9', revision: 8, sort: 'custom' });

      prisma.binderCard.create.mockClear();
      prisma.binderCard.findFirst.mockResolvedValue({ id: 2, itemId: 5 });
      const duplicate = await http
        .post('/binders/9/items')
        .set(asA)
        .send({ itemId: 4, expectedRevision: 8 })
        .expect(409);
      expect(duplicate.body.code).toBe('CARD_ALREADY_IN_BINDER');
      expect(prisma.binderCard.create).not.toHaveBeenCalled();

      // P2A26E1-216 : une revision perimee n'empeche plus l'ajout ; le verrou ne la compare pas.
      prisma.binderCard.findFirst.mockResolvedValue(null);
      prisma.binder.updateMany.mockClear();
      await http
        .post('/binders/9/items')
        .set(asA)
        .send({ itemId: 4, expectedRevision: 1 })
        .expect(201);
      expect(prisma.binder.updateMany).toHaveBeenCalledWith({
        where: { id: 9, userId: MOCK_USER_A_ID },
        data: { revision: { increment: 0 } },
      });
      expect(prisma.binderCard.create).toHaveBeenCalledTimes(1);

      // Le champ reste valide : une valeur mal formee est refusee.
      await http
        .post('/binders/9/items')
        .set(asA)
        .send({ itemId: 4, expectedRevision: -1 })
        .expect(400);

      // Classeur d'autrui ou supprime : 404, sans ecriture.
      prisma.binderCard.create.mockClear();
      prisma.binder.updateMany.mockResolvedValue({ count: 0 });
      await http
        .post('/binders/9/items')
        .set(asB)
        .send({ itemId: 4, expectedRevision: 8 })
        .expect(404);
      expect(prisma.binderCard.create).not.toHaveBeenCalled();
    });

    it('DELETE items: expectedRevision in the query, 409 when stale, 400 when invalid', async () => {
      const http = request(app.getHttpServer());
      prisma.binder.updateMany.mockResolvedValue({ count: 1 });
      prisma.binderCard.deleteMany.mockResolvedValue({ count: 1 });
      prisma.binder.findFirst.mockResolvedValue({ ...detail, revision: 9 });

      await http
        .delete('/binders/9/items/4?expectedRevision=8')
        .set(asA)
        .expect(200, { deleted: true });
      const v2 = await http
        .delete('/binders/9/items/4?expectedRevision=8')
        .set(asA)
        .set(version)
        .expect(200);
      expect(v2.body).toMatchObject({ id: '9', revision: 9, sort: 'custom' });
      await http.delete('/binders/9/items/4').set(asA).expect(200);

      prisma.binderCard.deleteMany.mockClear();
      await http
        .delete('/binders/9/items/4?expectedRevision=abc')
        .set(asA)
        .expect(400);
      prisma.binder.updateMany.mockResolvedValue({ count: 0 });
      prisma.binder.findFirst.mockResolvedValue({ id: 9 });
      const stale = await http
        .delete('/binders/9/items/4?expectedRevision=1')
        .set(asA)
        .expect(409);
      expect(stale.body.code).toBe('REVISION_CONFLICT');
      expect(prisma.binderCard.deleteMany).not.toHaveBeenCalled();
    });
  });

  describe('binders never carry a quantity (RM-BND-10)', () => {
    it.each([
      [{}, 'REQUIRED'],
      [{ name: '   ' }, 'REQUIRED'],
      [{ name: 'x'.repeat(101) }, 'TOO_LONG'],
    ])(
      'returns a field error for an invalid binder name on create (%p)',
      async (body, code) => {
        await request(app.getHttpServer())
          .post('/binders')
          .set(asA)
          .send(body)
          .expect(400)
          .expect(({ body }) => {
            expect(body).toMatchObject({
              code: 'VALIDATION_FAILED',
              errors: [{ field: 'name', code }],
            });
          });
        expect(prisma.binder.create).not.toHaveBeenCalled();
      },
    );

    it.each([
      [' ', 'REQUIRED'],
      ['x'.repeat(101), 'TOO_LONG'],
    ])(
      'returns a field error for an invalid binder name on update (%p)',
      async (name, code) => {
        await request(app.getHttpServer())
          .put('/binders/1')
          .set(asA)
          .send({ name })
          .expect(400)
          .expect(({ body }) => {
            expect(body).toMatchObject({
              code: 'VALIDATION_FAILED',
              errors: [{ field: 'name', code }],
            });
          });
        expect(prisma.binder.updateMany).not.toHaveBeenCalled();
      },
    );

    it('validates and normalizes binder colors on create and update', async () => {
      const http = request(app.getHttpServer());
      prisma.binder.create.mockResolvedValue({ id: 1, color: '#123ABC' });
      await http
        .post('/binders')
        .set(asA)
        .send({ name: 'Cards', color: '#123abc' })
        .expect(201);
      expect(prisma.binder.create).toHaveBeenCalledWith({
        data: {
          userId: MOCK_USER_A_ID,
          name: 'Cards',
          complete: false,
          color: '#123ABC',
        },
      });
      await http
        .post('/binders')
        .set(asA)
        .send({ name: 'Cards', color: '#abc' })
        .expect(400);
      await http.put('/binders/1').set(asA).send({ color: 'red' }).expect(400);
      prisma.binder.updateMany.mockResolvedValue({ count: 1 });
      prisma.binder.findFirst.mockResolvedValue({ id: 1, color: null });
      await http.put('/binders/1').set(asA).send({ color: null }).expect(200);
      expect(prisma.binder.updateMany).toHaveBeenCalledWith({
        where: { id: 1, userId: MOCK_USER_A_ID },
        data: { color: null },
      });
    });

    it('returns a conflict for another finish of a card already in the binder', async () => {
      prisma.binder.updateMany.mockResolvedValue({ count: 1 });
      prisma.item.findFirst.mockResolvedValue({ cardId: CARD.id });
      prisma.binderCard.findFirst.mockResolvedValue({ itemId: 4 });
      const response = await request(app.getHttpServer())
        .post('/binders/1/items')
        .set(asA)
        .send({ itemId: 9 })
        .expect(409);
      expect(response.body.code).toBe('CARD_ALREADY_IN_BINDER');
      expect(prisma.binderCard.create).not.toHaveBeenCalled();
    });

    it('refuses a quantity in the link body', async () => {
      await request(app.getHttpServer())
        .post('/binders/1/items')
        .set(asA)
        .send({ itemId: 1, quantity: 3 })
        .expect(400);
    });

    it('links an item of the same user and leaves the quantity alone', async () => {
      prisma.binder.updateMany.mockResolvedValue({ count: 1 });
      prisma.item.findFirst.mockResolvedValue({ cardId: CARD.id });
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
        data: { binderId: 1, itemId: 4, cardId: CARD.id, position: 0 },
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
        errors: [{ field: 'finish', code: 'INVALID' }],
      });
    });

    it('answers ITEM_NOT_FOUND for a missing item and NOT_FOUND for an unknown route', async () => {
      prisma.item.deleteMany.mockResolvedValue({ count: 0 });
      const http = request(app.getHttpServer());

      const missing = await http
        .delete('/collection/items/5')
        .set(asA)
        .expect(404);
      const route = await http.get('/nope').set(asA).expect(404);

      expect(missing.body).toMatchObject({
        statusCode: 404,
        code: 'ITEM_NOT_FOUND',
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

      expect(response.body).toMatchObject({ quantity: 2, duplicates: 1 });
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
