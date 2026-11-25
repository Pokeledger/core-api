// Historique de collection (docs/api/history.md) contre un VRAI PostgreSQL : le vrai client Prisma,
// les vraies requetes, les vraies migrations. Ignore tant que TEST_DATABASE_URL n'est pas defini.
//
// Meme base jetable que inventory-db.e2e-spec.ts, dans cet ordre :
//   0. CREATE SCHEMA catalog; CREATE SCHEMA collection; CREATE SCHEMA history;
//   1. catalog-sync : prisma/migrations/0_init_catalog/migration.sql
//   2. test/db/catalog-seed.sql
//   3. prisma/migrations/*/migration.sql de ce depot
// puis : TEST_DATABASE_URL=postgresql://... npm run test:db
// Chaque test utilise ses propres utilisateurs : aucune remise a zero necessaire.
import { createCatalogVerifyRateLimiter } from '../src/collection/catalog-verify-rate-limiter';
import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { StubCatalogVerifier } from '../src/collection/catalog-verifier';
import { ItemsService } from '../src/collection/items.service';
import { HistoryService } from '../src/history/history.service';
import { PrismaService } from '../src/prisma/prisma.service';

const describeDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;

describeDb('History against a real PostgreSQL', () => {
  let prisma: PrismaService;
  let items: ItemsService;
  let history: HistoryService;

  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(() => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    prisma = new PrismaService();
    items = new ItemsService(
      prisma,
      new StubCatalogVerifier(),
      createCatalogVerifyRateLimiter({}, {}),
    );
    history = new HistoryService(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
  });

  const add = (
    user: string,
    cardId: string,
    finish: 'normal' | 'holo' | 'reverse',
    quantity = 1,
  ) =>
    items
      .add(user, { cardId, finish, quantity, scanned: false })
      .then((result) => result.item);

  const everything = { limit: 50, order: 'desc', type: undefined } as const;
  const cleanUp = async (user: string) => {
    await prisma.movementEvent.deleteMany({ where: { userId: user } });
    await prisma.item.deleteMany({ where: { userId: user } });
  };

  it('writes one event per validated mutation and reads them newest first', async () => {
    const user = randomUUID();
    try {
      const holo = await add(user, 'swsh3-136', 'holo', 2);
      await items.update(user, Number(holo.id), { quantity: 5 });
      await items.update(user, Number(holo.id), { finish: 'reverse' });
      await items.remove(user, Number(holo.id));

      const page = await history.list(user, everything);

      expect(page.nextCursor).toBeNull();
      expect(
        page.items.map((event) => [
          event.type,
          'finish' in event ? event.finish : undefined,
          'previousFinish' in event ? event.previousFinish : undefined,
          'quantityDelta' in event ? event.quantityDelta : undefined,
        ]),
      ).toEqual([
        ['removal', 'reverse', undefined, -5],
        ['correction', 'reverse', 'holo', 5],
        ['correction', 'holo', undefined, 3],
        ['acquisition', 'holo', undefined, 2],
      ]);
      expect(page.items[3]).toMatchObject({
        card: { id: 'swsh3-136', name: 'Eevee', setName: 'Darkness Ablaze' },
      });
    } finally {
      await cleanUp(user);
    }
  });

  // P2A26E1-201 : chaque acquisition garde son mode d'ajout ; la possession cumulee reste scannee.
  it('keeps the scan marker of each acquisition of a cumulated possession', async () => {
    const user = randomUUID();
    try {
      await items.add(user, {
        cardId: 'swsh3-136',
        finish: 'holo',
        quantity: 1,
        scanned: true,
      });
      const cumulated = await add(user, 'swsh3-136', 'holo', 2);
      await items.update(user, Number(cumulated.id), { quantity: 4 });

      const page = await history.list(user, { ...everything, order: 'asc' });

      expect(cumulated).toMatchObject({ quantity: 3, scanned: true });
      expect(
        page.items.map((event) => [
          event.type,
          'scanned' in event ? event.scanned : '(absent)',
        ]),
      ).toEqual([
        ['acquisition', true],
        ['acquisition', false],
        ['correction', '(absent)'],
      ]);
    } finally {
      await cleanUp(user);
    }
  });

  it('writes no event for a refused mutation, and shows only the account events', async () => {
    const user = randomUUID();
    const other = randomUUID();
    try {
      const item = await add(other, 'sv1-1', 'normal');
      await expect(
        items.update(user, Number(item.id), { quantity: 9 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(items.remove(user, Number(item.id))).rejects.toBeInstanceOf(
        NotFoundException,
      );

      expect((await history.list(user, everything)).items).toEqual([]);
      expect((await history.list(other, everything)).items).toHaveLength(1);
    } finally {
      await cleanUp(user);
      await cleanUp(other);
    }
  });

  it('pages by cursor without repeating or skipping an event, even when new ones arrive', async () => {
    const user = randomUUID();
    try {
      const cardIds = ['swsh3-136', 'sv1-1', 'sv1-190', 'sv1-170', 'swsh3-201'];
      for (const cardId of cardIds) await add(user, cardId, 'holo');

      const first = await history.list(user, { ...everything, limit: 2 });
      // Un evenement arrive en tete entre deux lectures : les pages ne se decalent pas.
      await add(user, 'sv1-1', 'normal');
      const second = await history.list(user, {
        ...everything,
        limit: 2,
        cursor: first.nextCursor ?? undefined,
      });
      const third = await history.list(user, {
        ...everything,
        limit: 2,
        cursor: second.nextCursor ?? undefined,
      });

      const ids = [first, second, third].flatMap((page) =>
        page.items.map((event) => event.id),
      );
      expect(ids).toHaveLength(5);
      expect(new Set(ids).size).toBe(5);
      expect(third.nextCursor).toBeNull();
      expect(ids).toEqual([...ids].sort((a, b) => b - a));
    } finally {
      await cleanUp(user);
    }
  });

  it('records every one of 5 simultaneous adds (RM-ACC-13) with the same total', async () => {
    const user = randomUUID();
    try {
      await Promise.all(
        Array.from({ length: 5 }, () => add(user, 'swsh3-136', 'normal')),
      );

      const page = await history.list(user, everything);
      const stored = await prisma.item.findFirst({ where: { userId: user } });

      expect(stored?.quantity).toBe(5);
      expect(page.items).toHaveLength(5);
      expect(
        page.items.reduce(
          (sum, event) =>
            sum + ('quantityDelta' in event ? Number(event.quantityDelta) : 0),
          0,
        ),
      ).toBe(5);
    } finally {
      await cleanUp(user);
    }
  });

  it('reads imports and movements as one flow: no shared id, one total order, pages continue across both', async () => {
    const user = randomUUID();
    const summary = {
      copiesAdded: 5,
      cardsCreated: 2,
      cardsUpdated: 1,
      unrecognized: 0,
    };
    const confirmImport = async () => {
      const batch = await prisma.inventoryImport.create({
        data: {
          userId: user,
          expiresAt: new Date(Date.now() + 60_000),
          snapshot: {},
        },
      });
      return prisma.importEvent.create({
        data: { userId: user, importId: batch.id, summary },
      });
    };
    try {
      await add(user, 'swsh3-136', 'holo', 2);
      const firstImport = await confirmImport();
      await add(user, 'sv1-1', 'normal', 1);
      const secondImport = await confirmImport();
      await add(user, 'sv1-190', 'normal', 1);

      const all = await history.list(user, everything);
      const ids = all.items.map((event) => event.id);

      expect(all.items.map((event) => event.type)).toEqual([
        'acquisition',
        'import',
        'acquisition',
        'import',
        'acquisition',
      ]);
      expect(new Set(ids).size).toBe(5);
      expect(ids).toContain(firstImport.id);
      expect(ids).toContain(secondImport.id);
      expect(all.items[1]).toMatchObject({ type: 'import', summary });

      const walked: number[] = [];
      let cursor: string | undefined;
      do {
        const page = await history.list(user, {
          ...everything,
          limit: 2,
          cursor,
        });
        walked.push(...page.items.map((event) => event.id));
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      expect(walked).toEqual(ids);

      const imports = await history.list(user, {
        ...everything,
        type: 'import',
      });
      expect(imports.items.map((event) => event.id)).toEqual([
        secondImport.id,
        firstImport.id,
      ]);
      const movements = await history.list(user, {
        ...everything,
        type: 'acquisition',
      });
      expect(movements.items).toHaveLength(3);
    } finally {
      await prisma.importEvent.deleteMany({ where: { userId: user } });
      await prisma.inventoryImport.deleteMany({ where: { userId: user } });
      await cleanUp(user);
    }
  });

  it('filters by type and reverses the order', async () => {
    const user = randomUUID();
    try {
      const item = await add(user, 'sv1-1', 'normal', 3);
      await items.remove(user, Number(item.id));

      const removals = await history.list(user, {
        ...everything,
        type: 'removal',
      });
      const oldest = await history.list(user, {
        ...everything,
        order: 'asc',
      });

      expect(removals.items.map((event) => event.type)).toEqual(['removal']);
      expect(oldest.items.map((event) => event.type)).toEqual([
        'acquisition',
        'removal',
      ]);
    } finally {
      await cleanUp(user);
    }
  });
});
