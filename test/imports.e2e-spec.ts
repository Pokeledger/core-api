import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
} from '../src/collection/imports.service';
import {
  MOCK_TOKEN_USER_A,
  MOCK_USER_A_ID,
} from '../src/auth-guard/mock-session.lookup';

describe('Import HTTP contract', () => {
  let app: INestApplication<App>;
  const id = '10000000-0000-4000-8000-000000000056';
  const card = {
    id: 'card-a',
    ownerId: null,
    name: 'Card A',
    setId: null,
    set: null,
    collectionNumber: '1',
    rarity: null,
    supertype: null,
    types: [],
    pokedexNumbers: [],
    imageSmall: null,
    evolvesFrom: null,
    isSecret: null,
    hasNormal: true,
    hasHolo: true,
    hasReverse: false,
  };
  const tx = {
    $queryRaw: jest.fn(),
    $executeRaw: jest.fn(),
    inventoryImport: {
      findFirst: jest.fn(),
      update: jest.fn(),
      create: jest.fn(),
    },
    card: { findFirst: jest.fn(), findMany: jest.fn() },
    item: {
      findUnique: jest.fn(),
      updateMany: jest.fn(),
      create: jest.fn(),
      createMany: jest.fn(),
      findMany: jest.fn(),
    },
    importEvent: { create: jest.fn() },
  };
  const prisma = { ...tx, $transaction: jest.fn() };
  const owned = { id: 1, cardId: card.id, finish: 'normal', quantity: 3 };
  const auth = { Authorization: `Bearer ${MOCK_TOKEN_USER_A}` };
  const csv = 'pokeledger_card_id,finish,quantity\ncard-a,normal,2\n';
  const batch = () => ({
    id,
    userId: MOCK_USER_A_ID,
    revision: 1,
    expiresAt: new Date(Date.now() + 60_000),
    result: null,
    snapshot: {
      rows: [
        {
          card: { id: card.id },
          finish: 'normal',
          quantity: 2,
          existingQuantity: 3,
          resultingQuantity: 5,
          status: 'recognized',
        },
      ],
    },
  });
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(() => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation(
      (fn: (client: typeof tx) => unknown) => fn(tx),
    );
    tx.inventoryImport.findFirst.mockResolvedValue(batch());
    tx.inventoryImport.create.mockResolvedValue({ id, revision: 1 });
    tx.card.findFirst.mockResolvedValue(card);
    tx.card.findMany.mockResolvedValue([card]);
    // Account A owns 3 normal copies of card A (the batch() preview below).
    tx.item.findMany.mockResolvedValue([owned]);
    tx.$executeRaw.mockResolvedValue(1);
  });
  const confirm = (body: unknown = { previewRevision: 1 }) =>
    request(app.getHttpServer())
      .post(`/collection/imports/${id}/confirm`)
      .set(auth)
      .send(body);
  it('authenticates preview and confirmation', async () => {
    await request(app.getHttpServer())
      .post('/collection/imports/preview')
      .expect(401);
    await request(app.getHttpServer())
      .post(`/collection/imports/${id}/confirm`)
      .send({ previewRevision: 1 })
      .expect(401);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('previews without mutating stock', async () => {
    const r = await request(app.getHttpServer())
      .post('/collection/imports/preview')
      .set(auth)
      .field('format', 'pokeledger_csv_v1')
      .attach('file', Buffer.from(csv), 'inventory.csv')
      .expect(201);
    expect(r.body.summary.copiesToAdd).toBe(2);
    expect(tx.item.create).not.toHaveBeenCalled();
    expect(tx.item.updateMany).not.toHaveBeenCalled();
  });
  it('sets the limits asked by the client (P2A26E1-215)', () => {
    expect(MAX_IMPORT_ROWS).toBe(100_000);
    // An export line is about 100 bytes: the byte limit never refuses first.
    expect(MAX_IMPORT_BYTES).toBeGreaterThanOrEqual(MAX_IMPORT_ROWS * 160);
  });
  it.each([10_001, 100_000, 100_001])(
    'enforces the CSV data row limit with %i rows',
    async (rows) => {
      const content =
        'pokeledger_card_id,finish,quantity\n' +
        'card-a,normal,1\n'.repeat(rows);
      const r = await request(app.getHttpServer())
        .post('/collection/imports/preview')
        .set(auth)
        .field('format', 'pokeledger_csv_v1')
        .attach('file', Buffer.from(content), 'inventory.csv')
        .expect(rows <= MAX_IMPORT_ROWS ? 201 : 413);
      if (rows <= MAX_IMPORT_ROWS) {
        expect(r.body.summary.validRows).toBe(rows);
      } else {
        expect(r.body.code).toBe('IMPORT_TOO_LARGE');
        expect(r.body.message).toContain('100000');
        expect(tx.inventoryImport.create).not.toHaveBeenCalled();
      }
    },
    30_000,
  );
  it('refuses a file over the byte limit with IMPORT_TOO_LARGE', async () => {
    const header = 'pokeledger_card_id,finish,quantity,name\n';
    const content = Buffer.alloc(MAX_IMPORT_BYTES + 1, 'a');
    content.write(header);
    const r = await request(app.getHttpServer())
      .post('/collection/imports/preview')
      .set(auth)
      .field('format', 'pokeledger_csv_v1')
      .attach('file', content, 'inventory.csv')
      .expect(413);
    expect(r.body.code).toBe('IMPORT_TOO_LARGE');
    expect(tx.inventoryImport.create).not.toHaveBeenCalled();
  }, 30_000);
  it('stores a slim snapshot: only what confirmation reads', async () => {
    tx.item.findMany.mockResolvedValue([]);
    await request(app.getHttpServer())
      .post('/collection/imports/preview')
      .set(auth)
      .field('format', 'pokeledger_csv_v1')
      .attach('file', Buffer.from(csv), 'inventory.csv')
      .expect(201);
    const { snapshot } = tx.inventoryImport.create.mock.calls[0][0].data;
    expect(snapshot.rows).toEqual([
      {
        card: { id: card.id, availableFinishes: ['normal', 'holo'] },
        finish: 'normal',
        quantity: 2,
        existingQuantity: 0,
        resultingQuantity: 2,
        status: 'recognized',
      },
    ]);
  });
  it('merges and persists result and a single event in one transaction', async () => {
    const r = await confirm().expect(200);
    expect(r.body.summary).toEqual({
      copiesAdded: 2,
      cardsCreated: 0,
      cardsUpdated: 1,
      unrecognized: 0,
    });
    expect(tx.importEvent.create).toHaveBeenCalledTimes(1);
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.item.createMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ isolationLevel: 'Serializable' }),
    );
  });
  it('replays a completed expired batch without writing again', async () => {
    const result = {
      id,
      status: 'completed',
      summary: {
        copiesAdded: 2,
        cardsCreated: 0,
        cardsUpdated: 1,
        unrecognized: 0,
      },
    };
    tx.inventoryImport.findFirst.mockResolvedValue({
      ...batch(),
      result,
      expiresAt: new Date(0),
    });
    const r = await confirm().expect(200);
    expect(r.body).toEqual(result);
    expect(tx.$executeRaw).not.toHaveBeenCalled();
    expect(tx.importEvent.create).not.toHaveBeenCalled();
  });
  it.each([
    {},
    { previewRevision: 0 },
    { previewRevision: '1' },
    { previewRevision: 1, userId: 'other' },
  ])('validates confirmation body %j', async (body) => {
    await confirm(body).expect(400);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('hides batches owned by another account', async () => {
    tx.inventoryImport.findFirst.mockResolvedValue(null);
    await confirm().expect(404);
    expect(tx.inventoryImport.findFirst).toHaveBeenCalledWith({
      where: { id, userId: MOCK_USER_A_ID },
    });
  });
  it('rejects expired preview', async () => {
    tx.inventoryImport.findFirst.mockResolvedValue({
      ...batch(),
      expiresAt: new Date(0),
    });
    const r = await confirm().expect(410);
    expect(r.body.code).toBe('IMPORT_PREVIEW_EXPIRED');
  });
  it('rejects stale revision', async () => {
    const r = await confirm({ previewRevision: 2 }).expect(409);
    expect(r.body.code).toBe('IMPORT_PREVIEW_STALE');
  });
  it('rejects changed stock', async () => {
    tx.item.findMany.mockResolvedValue([{ ...owned, quantity: 4 }]);
    await confirm().expect(409);
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });
  it('rejects stock changed between the read and the write', async () => {
    tx.item.findMany.mockResolvedValue([owned]);
    tx.$executeRaw.mockResolvedValue(0);
    const r = await confirm().expect(409);
    expect(r.body.code).toBe('IMPORT_PREVIEW_STALE');
    expect(tx.importEvent.create).not.toHaveBeenCalled();
  });
  it('creates missing possessions in one batch', async () => {
    tx.inventoryImport.findFirst.mockResolvedValue({
      ...batch(),
      snapshot: {
        rows: [
          {
            card: { id: card.id },
            finish: 'holo',
            quantity: 4,
            existingQuantity: 0,
            resultingQuantity: 4,
            status: 'recognized',
          },
        ],
      },
    });
    const r = await confirm().expect(200);
    expect(r.body.summary).toMatchObject({ cardsCreated: 1, cardsUpdated: 0 });
    expect(tx.item.createMany).toHaveBeenCalledWith({
      data: [
        {
          userId: MOCK_USER_A_ID,
          cardId: card.id,
          finish: 'holo',
          quantity: 4,
        },
      ],
    });
  });
  it('rejects a card that is no longer visible', async () => {
    tx.card.findMany.mockResolvedValue([]);
    await confirm().expect(409);
  });
  it('retries serialization failures', async () => {
    prisma.$transaction.mockRejectedValueOnce({ code: 'P2034' });
    await confirm().expect(200);
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });
  it('retries raw row-lock serialization failures', async () => {
    prisma.$transaction.mockRejectedValueOnce({
      code: 'P2010',
      meta: { driverAdapterError: { cause: { originalCode: '40001' } } },
    });
    await confirm().expect(200);
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });
  it('does not invent an event for an empty import', async () => {
    tx.inventoryImport.findFirst.mockResolvedValue({
      ...batch(),
      snapshot: { rows: [] },
    });
    await confirm().expect(200);
    expect(tx.importEvent.create).not.toHaveBeenCalled();
  });
});
