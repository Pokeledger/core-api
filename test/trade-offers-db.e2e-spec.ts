// Test contre un VRAI PostgreSQL : les cartes declarees disponibles a l'echange (P2A26E1-163).
// Ignore tant que TEST_DATABASE_URL n'est pas defini. Meme preparation que
// inventory-db.e2e-spec.ts (catalogue de catalog-sync, `test/db/catalog-seed.sql`, puis les
// migrations de ce depot). Chaque test utilise ses propres utilisateurs.
import { randomUUID } from 'node:crypto';
import { StubCatalogVerifier } from '../src/collection/catalog-verifier';
import { ItemsService } from '../src/collection/items.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { TradeOffersService } from '../src/trade-offers/trade-offers.service';

const describeDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return 'no error';
  } catch (error) {
    const body = (
      error as { getResponse?: () => { code?: string } }
    ).getResponse?.();
    return body?.code ?? String(error);
  }
};

describeDb('Trade offers against a real PostgreSQL', () => {
  let prisma: PrismaService;
  let offers: TradeOffersService;
  let items: ItemsService;
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(() => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    prisma = new PrismaService();
    offers = new TradeOffersService(prisma);
    items = new ItemsService(prisma, new StubCatalogVerifier());
  });

  afterAll(async () => {
    await prisma.$disconnect();
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
  });

  const own = (
    user: string,
    quantity: number,
    finish: 'holo' | 'normal' = 'holo',
  ) =>
    items
      .add(user, { cardId: 'swsh3-136', finish, quantity, scanned: false })
      .then((result) => ({ ...result.item, id: Number(result.item.id) }));

  const clean = async (...users: string[]) => {
    await prisma.item.deleteMany({ where: { userId: { in: users } } });
  };

  it('declares an owned possession and reads it back with the Android shape', async () => {
    const user = randomUUID();
    try {
      const item = await own(user, 3);
      const offer = await offers.create(user, { itemId: item.id, quantity: 2 });

      expect(offer).toMatchObject({
        quantity: 2,
        status: 'active',
        revision: 1,
        owner: { id: user },
        offeredCard: { finish: 'holo', card: { id: 'swsh3-136' } },
      });
      const page = await offers.list(user, { page: 1, pageSize: 20 });
      expect(page.total).toBe(1);
      await expect(offers.findById(user, offer.id)).resolves.toMatchObject({
        id: offer.id,
      });
    } finally {
      await clean(user);
    }
  });

  it('refuses the possession of another account and a quantity above the stock', async () => {
    const [alice, bob] = [randomUUID(), randomUUID()];
    try {
      const item = await own(alice, 2);
      expect(
        await codeOf(offers.create(bob, { itemId: item.id, quantity: 1 })),
      ).toBe('ITEM_NOT_FOUND');
      expect(
        await codeOf(offers.create(alice, { itemId: item.id, quantity: 3 })),
      ).toBe('OFFER_UNAVAILABLE');
    } finally {
      await clean(alice, bob);
    }
  });

  it('keeps one active offer per possession, even when two requests race', async () => {
    const user = randomUUID();
    try {
      const item = await own(user, 4);
      const results = await Promise.all([
        codeOf(offers.create(user, { itemId: item.id, quantity: 1 })),
        codeOf(offers.create(user, { itemId: item.id, quantity: 2 })),
      ]);

      expect(results.filter((r) => r === 'no error')).toHaveLength(1);
      expect(results.filter((r) => r === 'OFFER_UNAVAILABLE')).toHaveLength(1);
      const active = await prisma.tradeOffer.count({
        where: { itemId: item.id, status: 'active' },
      });
      expect(active).toBe(1);
    } finally {
      await clean(user);
    }
  });

  it('changes with the revision, refuses a stale one, withdraws, then allows a new declaration', async () => {
    const user = randomUUID();
    try {
      const item = await own(user, 4);
      const offer = await offers.create(user, { itemId: item.id, quantity: 1 });

      const changed = await offers.change(user, offer.id, {
        quantity: 3,
        expectedRevision: 1,
      });
      expect(changed).toMatchObject({ quantity: 3, revision: 2 });
      expect(
        await codeOf(
          offers.change(user, offer.id, { quantity: 2, expectedRevision: 1 }),
        ),
      ).toBe('REVISION_CONFLICT');

      await expect(offers.withdraw(user, offer.id, 2)).resolves.toEqual({
        id: offer.id,
      });
      expect(await codeOf(offers.findById(user, offer.id))).toBe(
        'OFFER_NOT_FOUND',
      );
      expect(await codeOf(offers.withdraw(user, offer.id, 3))).toBe(
        'OFFER_NOT_FOUND',
      );
      expect((await offers.list(user, { page: 1, pageSize: 20 })).total).toBe(
        0,
      );

      await expect(
        offers.create(user, { itemId: item.id, quantity: 2 }),
      ).resolves.toMatchObject({ status: 'active', quantity: 2 });
    } finally {
      await clean(user);
    }
  });

  it('shows an offer as unavailable when the stock falls under it, and never touches the stock itself', async () => {
    const user = randomUUID();
    try {
      const item = await own(user, 3);
      const offer = await offers.create(user, { itemId: item.id, quantity: 3 });

      await prisma.item.update({
        where: { id: item.id },
        data: { quantity: 1 },
      });
      await expect(offers.findById(user, offer.id)).resolves.toMatchObject({
        status: 'unavailable',
      });
      const row = await prisma.item.findUniqueOrThrow({
        where: { id: item.id },
      });
      expect(row.quantity).toBe(1);
    } finally {
      await clean(user);
    }
  });

  it('lists only the own offers, newest first, one page at a time', async () => {
    const [alice, bob] = [randomUUID(), randomUUID()];
    try {
      const [a1, a2] = [
        await own(alice, 1, 'holo'),
        await own(alice, 1, 'normal'),
      ];
      await own(bob, 1);
      await offers.create(alice, { itemId: a1.id, quantity: 1 });
      const second = await offers.create(alice, { itemId: a2.id, quantity: 1 });
      await offers.create(bob, {
        itemId: (await prisma.item.findFirstOrThrow({ where: { userId: bob } }))
          .id,
        quantity: 1,
      });

      const first = await offers.list(alice, { page: 1, pageSize: 1 });
      expect(first).toMatchObject({ total: 2, page: 1, pageSize: 1 });
      expect(first.items[0].id).toBe(second.id);
      expect(
        (await offers.list(alice, { page: 2, pageSize: 1 })).items,
      ).toHaveLength(1);
    } finally {
      await clean(alice, bob);
    }
  });

  it('deletes the offer with its possession (cascade)', async () => {
    const user = randomUUID();
    try {
      const item = await own(user, 2);
      await offers.create(user, { itemId: item.id, quantity: 1 });

      await prisma.item.delete({ where: { id: item.id } });

      expect(
        await prisma.tradeOffer.count({ where: { itemId: item.id } }),
      ).toBe(0);
    } finally {
      await clean(user);
    }
  });
});
