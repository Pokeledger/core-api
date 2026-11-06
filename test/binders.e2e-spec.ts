import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { Prisma } from '../src/generated/prisma/client';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Binder API (e2e)', () => {
  let app: INestApplication<App>;
  const mockUser = { id: 'a3bb189e-8bf9-3888-9912-ace4e6543002' };
  const originalNodeEnv = process.env.NODE_ENV;
  const originalFlag = process.env.ENABLE_UNPROTECTED_BINDERS_ROUTE;
  const binder = {
    findMany: jest.fn(),
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    delete: jest.fn(),
    deleteMany: jest.fn(),
  };
  const binderCard = {
    findMany: jest.fn(),
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    deleteMany: jest.fn(),
  };
  const cardState = {
    aggregate: jest.fn(),
    findFirst: jest.fn(),
    create: jest.fn(),
    upsert: jest.fn(),
    update: jest.fn(),
    deleteMany: jest.fn(),
  };
  const catalogCard = {
    findUnique: jest.fn(),
  };
  const transaction = jest.fn();
  const transactionClient = {
    binder,
    binderCard,
    cardState,
    card: catalogCard,
  };

  beforeEach(async () => {
    process.env.NODE_ENV = 'development';
    process.env.ENABLE_UNPROTECTED_BINDERS_ROUTE = 'true';
    for (const model of [binder, binderCard, cardState, catalogCard]) {
      for (const method of Object.values(model)) method.mockReset();
    }
    catalogCard.findUnique.mockResolvedValue({ id: 'sv1-1' });
    transaction.mockReset();
    transaction.mockImplementation((operation) =>
      typeof operation === 'function'
        ? operation(transactionClient)
        : Promise.all(operation),
    );

    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({
        binder,
        binderCard,
        cardState,
        card: catalogCard,
        $transaction: transaction,
      })
      .compile();
    app = module.createNestApplication();
    await app.init();
  });

  it('rejects prototype property names as card state filters', async () => {
    await request(app.getHttpServer())
      .get('/binder/8/cards')
      .query({ state: '__proto__' })
      .expect(400);

    expect(binderCard.findMany).not.toHaveBeenCalled();
  });

  afterEach(async () => {
    await app.close();
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalFlag === undefined)
      delete process.env.ENABLE_UNPROTECTED_BINDERS_ROUTE;
    else process.env.ENABLE_UNPROTECTED_BINDERS_ROUTE = originalFlag;
  });

  it('retries a catalog card addition after a serialization conflict', async () => {
    const association = {
      id: 12,
      binderId: 8,
      cardId: 'sv1-1',
      quantity: 1,
      scanned: false,
    };
    binder.findUnique.mockResolvedValue({ id: 8 });
    transaction.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError(
        'Transaction failed due to a write conflict or a deadlock',
        { code: 'P2034', clientVersion: 'test' },
      ),
    );
    binderCard.create.mockResolvedValue(association);

    await request(app.getHttpServer())
      .post('/binder/8/cards')
      .send({ cardId: 'sv1-1', scanned: false, quantity: 1 })
      .expect(201)
      .expect(association);

    expect(transaction).toHaveBeenCalledTimes(2);
    expect(binderCard.create).toHaveBeenCalledTimes(1);
  });

  it('returns a conflict after catalog card retries are exhausted', async () => {
    binder.findUnique.mockResolvedValue({ id: 8 });
    transaction.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError(
        'Transaction failed due to a write conflict or a deadlock',
        { code: 'P2034', clientVersion: 'test' },
      ),
    );

    await request(app.getHttpServer())
      .post('/binder/8/cards')
      .send({ cardId: 'sv1-1', scanned: false, quantity: 1 })
      .expect(409);

    expect(transaction).toHaveBeenCalledTimes(3);
    expect(binderCard.create).not.toHaveBeenCalled();
  });

  it.each([
    ['PUT', '/binder/8/cards/12', { quantity: 2 }, 200],
    [
      'POST',
      '/binder/8/cards/12/states',
      { state: 'normal', quantity: 1 },
      201,
    ],
    ['PUT', '/binder/8/cards/12/states/21', { quantity: 1 }, 200],
  ])(
    'retries %s %s after a serialization conflict',
    async (method, path, body, successStatus) => {
      binderCard.findFirst.mockResolvedValue({ id: 12, quantity: 3 });
      binderCard.findUnique.mockResolvedValue({ id: 12, quantity: 3 });
      cardState.aggregate.mockResolvedValue({ _sum: { quantity: 0 } });
      cardState.findFirst.mockResolvedValue({
        id: 21,
        binderCardId: 12,
        state: 'normal',
        quantity: 1,
      });
      cardState.upsert.mockResolvedValue({
        id: 21,
        binderCardId: 12,
        state: 'normal',
        quantity: 1,
      });
      cardState.update.mockResolvedValue({
        id: 21,
        binderCardId: 12,
        state: 'normal',
        quantity: 1,
      });
      transaction.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError(
          'Transaction failed due to a write conflict or a deadlock',
          { code: 'P2034', clientVersion: 'test' },
        ),
      );

      const call =
        method === 'PUT'
          ? request(app.getHttpServer()).put(path)
          : request(app.getHttpServer()).post(path);
      await call.send(body).expect(successStatus);

      expect(transaction).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    ['PUT', '/binder/8/cards/12', { quantity: 2 }],
    ['POST', '/binder/8/cards/12/states', { state: 'normal', quantity: 1 }],
    ['PUT', '/binder/8/cards/12/states/21', { quantity: 1 }],
  ])(
    'returns 409 when %s %s exhausts serialization retries',
    async (method, path, body) => {
      transaction.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError(
          'Transaction failed due to a write conflict or a deadlock',
          { code: 'P2034', clientVersion: 'test' },
        ),
      );

      const call =
        method === 'PUT'
          ? request(app.getHttpServer()).put(path)
          : request(app.getHttpServer()).post(path);
      await call.send(body).expect(409);

      expect(transaction).toHaveBeenCalledTimes(3);
    },
  );

  it('lists binders for a user', async () => {
    const binders = [{ id: 8, userId: mockUser.id, name: 'Favoris' }];
    binder.findMany.mockResolvedValue(binders);

    await request(app.getHttpServer())
      .get(`/${mockUser.id}/binder`)
      .expect(200)
      .expect(binders);
    expect(binder.findMany).toHaveBeenCalledWith({
      where: { userId: mockUser.id },
      orderBy: { id: 'asc' },
    });
  });

  it('filters binders by name', async () => {
    binder.findMany.mockResolvedValue([]);

    await request(app.getHttpServer())
      .get(`/${mockUser.id}/binder`)
      .query({ name: 'favoris' })
      .expect(200)
      .expect([]);
    expect(binder.findMany).toHaveBeenCalledWith({
      where: {
        userId: mockUser.id,
        name: { contains: 'favoris', mode: 'insensitive' },
      },
      orderBy: { id: 'asc' },
    });
  });

  it('rejects unknown binder request fields', async () => {
    await request(app.getHttpServer())
      .put(`/${mockUser.id}/binder/8`)
      .send({ name: 'Favoris', compleete: true })
      .expect(400);

    expect(binder.update).not.toHaveBeenCalled();
  });

  it('updates a binder and returns the updated record atomically', async () => {
    const updatedBinder = {
      id: 8,
      userId: mockUser.id,
      name: 'Favoris',
      complete: true,
    };
    binder.update.mockResolvedValue(updatedBinder);

    await request(app.getHttpServer())
      .put(`/${mockUser.id}/binder/8`)
      .send({ name: 'Favoris', complete: true })
      .expect(200)
      .expect(updatedBinder);

    expect(binder.update).toHaveBeenCalledWith({
      where: { id: 8, userId: mockUser.id },
      data: { name: 'Favoris', complete: true },
    });
    expect(binder.findUnique).not.toHaveBeenCalled();
  });

  it('filters binder cards by card name, state and scanned status', async () => {
    binder.findUnique.mockResolvedValue({ id: 8 });
    binderCard.findMany.mockResolvedValue([]);

    await request(app.getHttpServer())
      .get('/binder/8/cards')
      .query({ name: 'pikachu', state: 'full-holo', scanned: 'false' })
      .expect(200)
      .expect([]);
    expect(binderCard.findMany).toHaveBeenCalledWith({
      where: {
        binderId: 8,
        OR: [
          {
            card: {
              is: { name: { contains: 'pikachu', mode: 'insensitive' } },
            },
          },
          { manualName: { contains: 'pikachu', mode: 'insensitive' } },
        ],
        states: {
          some: { state: 'full_holo' },
        },
        scanned: false,
      },
      include: { card: true, states: true },
      orderBy: { id: 'asc' },
    });
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'ReadCommitted',
    });
  });

  it('returns not found when listing cards for a missing binder', async () => {
    binder.findUnique.mockResolvedValue(null);

    await request(app.getHttpServer()).get('/binder/8/cards').expect(404);

    expect(transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'ReadCommitted',
    });
    expect(binderCard.findMany).not.toHaveBeenCalled();
  });

  it('rejects invalid binder card filters', async () => {
    await request(app.getHttpServer())
      .get('/binder/8/cards')
      .query({ scanned: 'yes' })
      .expect(400);
    expect(binder.findUnique).not.toHaveBeenCalled();
    expect(binderCard.findMany).not.toHaveBeenCalled();
  });

  it.each(['holo', 'full_holo', 'reverse', '__proto__'])(
    'rejects unsupported card state filter %s',
    async (state) => {
      await request(app.getHttpServer())
        .get('/binder/8/cards')
        .query({ state })
        .expect(400);
      expect(binder.findUnique).not.toHaveBeenCalled();
      expect(binderCard.findMany).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['normal', 'normal'],
    ['holographique', 'holographique'],
    ['reverse-holo', 'reverse_holo'],
    ['full-holo', 'full_holo'],
  ])('filters by the supported card state %s', async (state, prismaEtat) => {
    binder.findUnique.mockResolvedValue({ id: 8 });
    binderCard.findMany.mockResolvedValue([]);

    await request(app.getHttpServer())
      .get('/binder/8/cards')
      .query({ state })
      .expect(200)
      .expect([]);
    expect(binderCard.findMany).toHaveBeenCalledWith({
      where: {
        binderId: 8,
        states: { some: { state: prismaEtat } },
      },
      include: { card: true, states: true },
      orderBy: { id: 'asc' },
    });
  });

  it('creates multiple distinct states when adding a card', async () => {
    binder.findUnique.mockResolvedValue({ id: 8 });
    binderCard.create.mockResolvedValue({ id: 12 });

    await request(app.getHttpServer())
      .post('/binder/8/cards')
      .send({
        cardId: 'sv1-1',
        scanned: false,
        quantity: 5,
        states: [
          { state: 'normal', quantity: 2 },
          { state: 'reverse-holo', quantity: 3 },
        ],
      })
      .expect(201);
    expect(binderCard.create).toHaveBeenCalledWith({
      data: {
        binderId: 8,
        cardId: 'sv1-1',
        scanned: false,
        quantity: 5,
        states: {
          create: [
            { state: 'normal', quantity: 2 },
            { state: 'reverse_holo', quantity: 3 },
          ],
        },
      },
      include: { card: true, states: true },
    });
  });

  it.each([
    [
      '/binder/8/cards',
      {
        cardId: 'sv1-1',
        scanned: false,
        quantity: 1,
        scannned: true,
      },
    ],
    [
      '/binder/8/manual-cards',
      {
        name: 'Manual',
        scanned: false,
        quantity: 1,
        states: [{ state: 'normal', quantity: 1, extra: true }],
      },
    ],
  ])('rejects unknown card fields in %s', async (path, body) => {
    await request(app.getHttpServer()).post(path).send(body).expect(400);

    expect(transaction).not.toHaveBeenCalled();
    expect(binderCard.create).not.toHaveBeenCalled();
  });

  it('rejects prototype property names as initial card states', async () => {
    const body = JSON.parse(
      '{"cardId":"sv1-1","scanned":false,"quantity":1,"state":"__proto__"}',
    );
    await request(app.getHttpServer())
      .post('/binder/8/cards')
      .send(body)
      .expect(400);

    expect(transaction).not.toHaveBeenCalled();
  });

  it.each(['/binder/8/cards', '/binder/8/manual-cards'])(
    'checks that binder %s exists inside the add transaction',
    async (path) => {
      binder.findUnique.mockResolvedValue(null);

      const body =
        path === '/binder/8/cards'
          ? { cardId: 'sv1-1', scanned: false, quantity: 1 }
          : { name: 'Manual', scanned: false, quantity: 1 };
      await request(app.getHttpServer()).post(path).send(body).expect(404);

      expect(transaction).toHaveBeenCalledTimes(1);
      expect(binder.findUnique).toHaveBeenCalledWith({
        where: { id: 8 },
        select: { id: true },
      });
      expect(binderCard.create).not.toHaveBeenCalled();
    },
  );

  it.each(['/binder/8/cards', '/binder/8/manual-cards'])(
    'returns not found when binder %s is deleted during insertion',
    async (path) => {
      binder.findUnique
        .mockResolvedValueOnce({ id: 8 })
        .mockResolvedValueOnce(null);
      binderCard.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError(
          'Foreign key constraint failed',
          { code: 'P2003', clientVersion: 'test' },
        ),
      );
      const body =
        path === '/binder/8/cards'
          ? { cardId: 'sv1-1', scanned: false, quantity: 1 }
          : { name: 'Manual', scanned: false, quantity: 1 };

      await request(app.getHttpServer()).post(path).send(body).expect(404);

      expect(binder.findUnique).toHaveBeenCalledTimes(2);
      expect(transaction).toHaveBeenCalledTimes(1);
    },
  );

  it('returns a conflict after bounded manual card retries are exhausted', async () => {
    binder.findUnique.mockResolvedValue({ id: 8 });
    binderCard.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );

    await request(app.getHttpServer())
      .post('/binder/8/manual-cards')
      .send({ name: 'Manual', scanned: false, quantity: 1 })
      .expect(409);

    expect(transaction).toHaveBeenCalledTimes(3);
    expect(binderCard.create).toHaveBeenCalledTimes(3);
  });

  it('rejects a catalog card that does not exist', async () => {
    binder.findUnique.mockResolvedValue({ id: 8 });
    catalogCard.findUnique.mockResolvedValue(null);

    await request(app.getHttpServer())
      .post('/binder/8/cards')
      .send({
        cardId: 'unknown-card',
        scanned: false,
        quantity: 1,
      })
      .expect(404);
    expect(catalogCard.findUnique).toHaveBeenCalledWith({
      where: { id: 'unknown-card' },
      select: { id: true },
    });
    expect(binderCard.create).not.toHaveBeenCalled();
  });

  it('adds an out-of-catalog card through the separate manual route', async () => {
    binder.findUnique.mockResolvedValue({ id: 8 });
    const manualCard = {
      id: 13,
      binderId: 8,
      cardId: null,
      manualName: 'Promo spéciale',
      manualSetName: 'Promo',
      manualNumber: 'P-01',
      scanned: false,
      quantity: 2,
      states: [{ state: 'normal', quantity: 2 }],
    };
    binderCard.create.mockResolvedValue(manualCard);

    await request(app.getHttpServer())
      .post('/binder/8/manual-cards')
      .send({
        name: 'Promo spéciale',
        setName: 'Promo',
        number: 'P-01',
        scanned: false,
        quantity: 2,
      })
      .expect(201)
      .expect(manualCard);
    expect(binderCard.create).toHaveBeenCalledWith({
      data: {
        binderId: 8,
        scanned: false,
        quantity: 2,
        manualName: 'Promo spéciale',
        manualSetName: 'Promo',
        manualNumber: 'P-01',
        states: { create: { state: 'normal', quantity: 2 } },
      },
      include: { card: true, states: true },
    });
    expect(catalogCard.findUnique).not.toHaveBeenCalled();
  });

  it('finds legacy manual cards with empty optional identity fields', async () => {
    binder.findUnique.mockResolvedValue({ id: 8 });
    binderCard.findFirst.mockResolvedValue({ id: 13, quantity: 2 });
    const mergedCard = {
      id: 13,
      binderId: 8,
      manualName: 'Manual',
      quantity: 3,
      states: [{ state: 'normal', quantity: 3 }],
    };
    binderCard.findUnique.mockResolvedValue(mergedCard);
    cardState.aggregate.mockResolvedValue({ _sum: { quantity: 2 } });

    await request(app.getHttpServer())
      .post('/binder/8/manual-cards')
      .send({ name: 'Manual', scanned: false, quantity: 1 })
      .expect(201)
      .expect(mergedCard);

    expect(binderCard.findFirst).toHaveBeenCalledWith({
      where: {
        binderId: 8,
        cardId: null,
        manualName: 'Manual',
        AND: [
          {
            OR: [{ manualSetName: null }, { manualSetName: '' }],
          },
          {
            OR: [{ manualNumber: null }, { manualNumber: '' }],
          },
        ],
      },
      select: { id: true, quantity: true },
    });
    expect(binderCard.create).not.toHaveBeenCalled();
  });

  it('retries a manual card insert after a uniqueness conflict', async () => {
    binder.findUnique.mockResolvedValue({ id: 8 });
    binderCard.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 13, quantity: 2 });
    const mergedCard = {
      id: 13,
      binderId: 8,
      quantity: 3,
      states: [{ state: 'normal', quantity: 3 }],
    };
    binderCard.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    binderCard.findUnique.mockResolvedValue(mergedCard);
    cardState.aggregate.mockResolvedValue({ _sum: { quantity: 2 } });

    await request(app.getHttpServer())
      .post('/binder/8/manual-cards')
      .send({ name: 'Manual', scanned: false, quantity: 1 })
      .expect(201)
      .expect(mergedCard);

    expect(transaction).toHaveBeenCalledTimes(2);
    expect(binderCard.update).toHaveBeenCalledWith({
      where: { id: 13 },
      data: { quantity: { increment: 1 }, scanned: false },
    });
  });

  it('requires a name for manual cards', async () => {
    await request(app.getHttpServer())
      .post('/binder/8/manual-cards')
      .send({ scanned: false, quantity: 1 })
      .expect(400);
    expect(binderCard.create).not.toHaveBeenCalled();
  });

  it.each([0, -1])(
    'rejects non-positive quantities across binder card operations (%s)',
    async (quantity) => {
      await request(app.getHttpServer())
        .post('/binder/8/cards')
        .send({ cardId: 'sv1-1', scanned: false, quantity })
        .expect(400);
      await request(app.getHttpServer())
        .put('/binder/8/cards/12')
        .send({ quantity })
        .expect(400);
      await request(app.getHttpServer())
        .post('/binder/8/cards/12/states')
        .send({ state: 'normal', quantity })
        .expect(400);
      await request(app.getHttpServer())
        .put('/binder/8/cards/12/states/21')
        .send({ quantity })
        .expect(400);
      await request(app.getHttpServer())
        .post('/binder/8/manual-cards')
        .send({ name: 'Manual', scanned: false, quantity })
        .expect(400);

      expect(binderCard.create).not.toHaveBeenCalled();
      expect(binderCard.update).not.toHaveBeenCalled();
      expect(cardState.create).not.toHaveBeenCalled();
      expect(cardState.upsert).not.toHaveBeenCalled();
    },
  );

  it('rejects initial state quantities above the card quantity', async () => {
    await request(app.getHttpServer())
      .post('/binder/8/cards')
      .send({
        cardId: 'sv1-1',
        scanned: false,
        quantity: 4,
        states: [
          { state: 'normal', quantity: 3 },
          { state: 'holographique', quantity: 2 },
        ],
      })
      .expect(400);
    expect(binderCard.create).not.toHaveBeenCalled();
  });

  it('rejects duplicate states in the initial card state list', async () => {
    await request(app.getHttpServer())
      .post('/binder/8/cards')
      .send({
        cardId: 'sv1-1',
        scanned: false,
        quantity: 4,
        states: [
          { state: 'normal', quantity: 1 },
          { state: 'normal', quantity: 2 },
        ],
      })
      .expect(400);
    expect(binderCard.create).not.toHaveBeenCalled();
  });

  it('returns a card association from the requested binder', async () => {
    const association = { id: 12, binderId: 8, cardId: 'sv1-1' };
    binderCard.findFirst.mockResolvedValue(association);

    await request(app.getHttpServer())
      .get('/binder/8/cards/12')
      .expect(200)
      .expect(association);
    expect(binderCard.findFirst).toHaveBeenCalledWith({
      where: { id: 12, binderId: 8 },
      include: { card: true, states: true },
    });
  });

  it('adds a card association with normal state by default', async () => {
    const body = {
      cardId: 'sv1-1',
      scanned: true,
      quantity: 1,
    };
    const association = { id: 12, binderId: 8, ...body };
    binder.findUnique.mockResolvedValue({ id: 8 });
    binderCard.create.mockResolvedValue(association);

    await request(app.getHttpServer())
      .post('/binder/8/cards')
      .send(body)
      .expect(201)
      .expect(association);
    expect(binderCard.create).toHaveBeenCalledWith({
      data: {
        binderId: 8,
        cardId: 'sv1-1',
        scanned: true,
        quantity: 1,
        states: { create: { state: 'normal', quantity: 1 } },
      },
      include: { card: true, states: true },
    });
  });

  it('increments quantity when the same card and state are added again', async () => {
    const firstAssociation = {
      id: 12,
      binderId: 8,
      cardId: 'sv1-1',
      quantity: 1,
      scanned: false,
      states: [{ state: 'normal', quantity: 1 }],
    };
    const mergedAssociation = {
      ...firstAssociation,
      quantity: 3,
      states: [{ state: 'normal', quantity: 3 }],
    };
    binder.findUnique.mockResolvedValue({ id: 8 });
    binderCard.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 12, quantity: 1 })
      .mockResolvedValueOnce(mergedAssociation);
    binderCard.create.mockResolvedValue(firstAssociation);
    cardState.aggregate.mockResolvedValue({ _sum: { quantity: 1 } });

    await request(app.getHttpServer())
      .post('/binder/8/cards')
      .send({
        cardId: 'sv1-1',
        scanned: false,
        quantity: 1,
      })
      .expect(201);
    await request(app.getHttpServer())
      .post('/binder/8/cards')
      .send({
        cardId: 'sv1-1',
        scanned: false,
        quantity: 2,
      })
      .expect(201)
      .expect(mergedAssociation);

    expect(binderCard.update).toHaveBeenCalledWith({
      where: { id: 12 },
      data: { quantity: { increment: 2 }, scanned: false },
    });
    expect(cardState.upsert).toHaveBeenCalledWith({
      where: {
        binderCardId_state: { binderCardId: 12, state: 'normal' },
      },
      create: {
        binderCardId: 12,
        state: 'normal',
        quantity: 2,
      },
      update: { quantity: { increment: 2 } },
    });
  });

  it.each([
    ['holographique', 'holographique'],
    ['reverse-holo', 'reverse_holo'],
    ['full-holo', 'full_holo'],
  ])('adds a card with the requested %s state', async (state, prismaEtat) => {
    binder.findUnique.mockResolvedValue({ id: 8 });
    binderCard.create.mockResolvedValue({
      id: 12,
      states: [{ state: prismaEtat, quantity: 2 }],
    });

    await request(app.getHttpServer())
      .post('/binder/8/cards')
      .send({
        cardId: 'sv1-1',
        scanned: false,
        quantity: 2,
        state,
      })
      .expect(201);
    expect(binderCard.create).toHaveBeenCalledWith({
      data: {
        binderId: 8,
        cardId: 'sv1-1',
        scanned: false,
        quantity: 2,
        states: { create: { state: prismaEtat, quantity: 2 } },
      },
      include: { card: true, states: true },
    });
  });

  it('rejects unsupported initial card state', async () => {
    await request(app.getHttpServer())
      .post('/binder/8/cards')
      .send({
        cardId: 'sv1-1',
        scanned: false,
        quantity: 1,
        state: 'holo',
      })
      .expect(400);
    expect(binder.findUnique).not.toHaveBeenCalled();
    expect(binderCard.create).not.toHaveBeenCalled();
  });

  it('adds a card state when its quantity fits the card quantity', async () => {
    const body = { state: 'reverse-holo', quantity: 1 };
    const created = {
      id: 21,
      binderCardId: 12,
      state: 'reverse_holo',
      quantity: 1,
    };
    binderCard.findFirst.mockResolvedValue({ id: 12, quantity: 3 });
    cardState.aggregate.mockResolvedValue({ _sum: { quantity: 1 } });
    cardState.upsert.mockResolvedValue(created);

    await request(app.getHttpServer())
      .post('/binder/8/cards/12/states')
      .send(body)
      .expect(201)
      .expect(created);
    expect(cardState.upsert).toHaveBeenCalledWith({
      where: {
        binderCardId_state: {
          binderCardId: 12,
          state: 'reverse_holo',
        },
      },
      create: {
        binderCardId: 12,
        state: 'reverse_holo',
        quantity: 1,
      },
      update: { quantity: { increment: 1 } },
    });
  });

  it('increments an existing state when adding the same state again', async () => {
    binderCard.findFirst.mockResolvedValue({ id: 12, quantity: 3 });
    cardState.aggregate.mockResolvedValue({ _sum: { quantity: 1 } });
    cardState.upsert.mockResolvedValue({
      id: 21,
      binderCardId: 12,
      state: 'normal',
      quantity: 2,
    });

    await request(app.getHttpServer())
      .post('/binder/8/cards/12/states')
      .send({ state: 'normal', quantity: 1 })
      .expect(201)
      .expect({
        id: 21,
        binderCardId: 12,
        state: 'normal',
        quantity: 2,
      });
    expect(cardState.upsert).toHaveBeenCalledWith({
      where: {
        binderCardId_state: { binderCardId: 12, state: 'normal' },
      },
      create: {
        binderCardId: 12,
        state: 'normal',
        quantity: 1,
      },
      update: { quantity: { increment: 1 } },
    });
  });

  it('rejects adding a card state when total state quantities exceed the card quantity', async () => {
    binderCard.findFirst.mockResolvedValue({ id: 12, quantity: 3 });
    cardState.aggregate.mockResolvedValue({ _sum: { quantity: 2 } });

    await request(app.getHttpServer())
      .post('/binder/8/cards/12/states')
      .send({ state: 'normal', quantity: 2 })
      .expect(400);
    expect(cardState.create).not.toHaveBeenCalled();
  });

  it('rejects reducing a card quantity below the sum of its states', async () => {
    binderCard.findFirst.mockResolvedValue({ id: 12, quantity: 4 });
    cardState.aggregate.mockResolvedValue({ _sum: { quantity: 3 } });

    await request(app.getHttpServer())
      .put('/binder/8/cards/12')
      .send({ quantity: 2 })
      .expect(400);
    expect(binderCard.update).not.toHaveBeenCalled();
  });

  it('rejects increasing a card state above the remaining card quantity', async () => {
    binderCard.findFirst.mockResolvedValue({ id: 12, quantity: 3 });
    cardState.findFirst.mockResolvedValue({
      id: 21,
      binderCardId: 12,
      quantity: 1,
    });
    cardState.aggregate.mockResolvedValue({ _sum: { quantity: 2 } });

    await request(app.getHttpServer())
      .put('/binder/8/cards/12/states/21')
      .send({ quantity: 2 })
      .expect(400);
    expect(cardState.update).not.toHaveBeenCalled();
  });

  it('allows removing a state from the selected card', async () => {
    cardState.deleteMany.mockResolvedValue({ count: 1 });

    await request(app.getHttpServer())
      .delete('/binder/8/cards/12/states/21')
      .expect(200)
      .expect({ deleted: true });
    expect(cardState.deleteMany).toHaveBeenCalledWith({
      where: {
        id: 21,
        binderCardId: 12,
        binderCard: { binderId: 8 },
      },
    });
  });

  it('removes a binder and its card associations together', async () => {
    binder.findFirst.mockResolvedValue({ id: 8 });
    binderCard.deleteMany.mockResolvedValue({ count: 2 });
    binder.delete.mockResolvedValue({ id: 8 });

    await request(app.getHttpServer())
      .delete(`/${mockUser.id}/binder/8`)
      .expect(200)
      .expect({ deleted: true, associationsDeleted: 2 });
    expect(binderCard.deleteMany).toHaveBeenCalledWith({
      where: { binderId: 8 },
    });
    expect(binder.findFirst).toHaveBeenCalledWith({
      where: { id: 8, userId: mockUser.id },
      select: { id: true },
    });
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'Serializable',
    });
    expect(binder.findFirst.mock.invocationCallOrder[0]).toBeLessThan(
      binderCard.deleteMany.mock.invocationCallOrder[0],
    );
  });

  it('retries binder removal after a concurrent card insert conflict', async () => {
    binder.findUnique.mockResolvedValue({ id: 8 });
    binder.findFirst.mockResolvedValue({ id: 8 });
    binderCard.deleteMany.mockResolvedValue({ count: 2 });
    binder.delete.mockResolvedValue({ id: 8 });
    transaction.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError(
        'Foreign key constraint failed',
        { code: 'P2003', clientVersion: 'test' },
      ),
    );

    await request(app.getHttpServer())
      .delete(`/${mockUser.id}/binder/8`)
      .expect(200)
      .expect({ deleted: true, associationsDeleted: 2 });

    expect(transaction).toHaveBeenCalledTimes(2);
    expect(binderCard.deleteMany).toHaveBeenCalledTimes(1);
  });

  it('does not delete another user binder card associations', async () => {
    binder.findFirst.mockResolvedValue(null);

    await request(app.getHttpServer())
      .delete(`/${mockUser.id}/binder/8`)
      .expect(404);
    expect(binderCard.deleteMany).not.toHaveBeenCalled();
    expect(binder.delete).not.toHaveBeenCalled();
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('hides the binder API when its development-only opt-in is absent', async () => {
    delete process.env.ENABLE_UNPROTECTED_BINDERS_ROUTE;
    await request(app.getHttpServer()).get('/binder/8/cards').expect(404);
    expect(binderCard.findMany).not.toHaveBeenCalled();
  });
});
