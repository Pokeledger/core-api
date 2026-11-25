// Test contre un VRAI PostgreSQL : les cartes declarees disponibles a l'echange (P2A26E1-163,
// 164, 165) : ecriture par le proprietaire, visibilite (public, prive, amis), filtres, liste d'envies.
// Ignore tant que TEST_DATABASE_URL n'est pas defini. Meme preparation que
// inventory-db.e2e-spec.ts (catalogue de catalog-sync, `test/db/catalog-seed.sql`, puis les
// migrations de ce depot). Chaque test utilise ses propres utilisateurs.
import { createCatalogVerifyRateLimiter } from '../src/collection/catalog-verify-rate-limiter';
import { randomUUID } from 'node:crypto';
import { StubCatalogVerifier } from '../src/collection/catalog-verifier';
import { ItemsService } from '../src/collection/items.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { ProfileDirectory } from '../src/social/profile-directory.service';
import {
  SocialGraphService,
  friendshipKey,
} from '../src/social/social-graph.service';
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
    offers = new TradeOffersService(
      prisma,
      new SocialGraphService(prisma),
      new ProfileDirectory(prisma),
    );
    items = new ItemsService(
      prisma,
      new StubCatalogVerifier(),
      createCatalogVerifyRateLimiter({}, {}),
    );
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

  // Le pseudo (20 caracteres au plus) vient de la session, comme en production.
  const sess = (user: string, username = 'trainer') => ({
    userId: user,
    username,
    role: 'user' as const,
  });

  const clean = async (...users: string[]) => {
    await prisma.item.deleteMany({ where: { userId: { in: users } } });
    await prisma.objective.deleteMany({ where: { userId: { in: users } } });
    await prisma.profile.deleteMany({ where: { id: { in: users } } });
  };

  const setVisibility = (user: string, visibility: 'public' | 'private') =>
    prisma.profile.update({ where: { id: user }, data: { visibility } });

  const befriend = (a: string, b: string) =>
    prisma.friendship.create({ data: friendshipKey(a, b) });

  // Une possession, puis une offre de `quantity` copies.
  const offerOf = async (
    user: string,
    cardId: string,
    finish: 'holo' | 'normal' | 'reverse',
    quantity = 1,
  ) => {
    const result = await items.add(user, {
      cardId,
      finish,
      quantity,
      scanned: false,
    });
    return offers.create(sess(user), {
      itemId: Number(result.item.id),
      quantity,
    });
  };

  const idsFor = async (
    user: string,
    query: Record<string, unknown> = {},
  ): Promise<string[]> =>
    (
      await offers.list(sess(user), { page: 1, pageSize: 100, ...query })
    ).items.map((offer) => offer.id);

  it('declares an owned possession and reads it back with the Android shape', async () => {
    const user = randomUUID();
    try {
      const item = await own(user, 3);
      const offer = await offers.create(sess(user), {
        itemId: item.id,
        quantity: 2,
      });

      expect(offer).toMatchObject({
        quantity: 2,
        status: 'active',
        revision: 1,
        owner: { id: user },
        offeredCard: { finish: 'holo', card: { id: 'swsh3-136' } },
      });
      const page = await offers.list(sess(user), { page: 1, pageSize: 20 });
      expect(page.total).toBe(1);
      await expect(
        offers.findById(sess(user), offer.id),
      ).resolves.toMatchObject({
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
        await codeOf(
          offers.create(sess(bob), { itemId: item.id, quantity: 1 }),
        ),
      ).toBe('ITEM_NOT_FOUND');
      expect(
        await codeOf(
          offers.create(sess(alice), { itemId: item.id, quantity: 3 }),
        ),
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
        codeOf(offers.create(sess(user), { itemId: item.id, quantity: 1 })),
        codeOf(offers.create(sess(user), { itemId: item.id, quantity: 2 })),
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
      const offer = await offers.create(sess(user), {
        itemId: item.id,
        quantity: 1,
      });

      const changed = await offers.change(sess(user), offer.id, {
        quantity: 3,
        expectedRevision: 1,
      });
      expect(changed).toMatchObject({ quantity: 3, revision: 2 });
      expect(
        await codeOf(
          offers.change(sess(user), offer.id, {
            quantity: 2,
            expectedRevision: 1,
          }),
        ),
      ).toBe('REVISION_CONFLICT');

      await expect(offers.withdraw(user, offer.id, 2)).resolves.toEqual({
        id: offer.id,
      });
      expect(await codeOf(offers.findById(sess(user), offer.id))).toBe(
        'OFFER_NOT_FOUND',
      );
      expect(await codeOf(offers.withdraw(user, offer.id, 3))).toBe(
        'OFFER_NOT_FOUND',
      );
      expect(
        (await offers.list(sess(user), { page: 1, pageSize: 20 })).total,
      ).toBe(0);

      await expect(
        offers.create(sess(user), { itemId: item.id, quantity: 2 }),
      ).resolves.toMatchObject({ status: 'active', quantity: 2 });
    } finally {
      await clean(user);
    }
  });

  it('shows an offer as unavailable when the stock falls under it, and never touches the stock itself', async () => {
    const user = randomUUID();
    try {
      const item = await own(user, 3);
      const offer = await offers.create(sess(user), {
        itemId: item.id,
        quantity: 3,
      });

      await prisma.item.update({
        where: { id: item.id },
        data: { quantity: 1 },
      });
      await expect(
        offers.findById(sess(user), offer.id),
      ).resolves.toMatchObject({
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
      await offers.create(sess(alice), { itemId: a1.id, quantity: 1 });
      const second = await offers.create(sess(alice), {
        itemId: a2.id,
        quantity: 1,
      });
      await offers.create(sess(bob), {
        itemId: (await prisma.item.findFirstOrThrow({ where: { userId: bob } }))
          .id,
        quantity: 1,
      });

      const first = await offers.list(sess(alice), { page: 1, pageSize: 1 });
      expect(first).toMatchObject({ total: 2, page: 1, pageSize: 1 });
      expect(first.items[0].id).toBe(second.id);
      expect(
        (await offers.list(sess(alice), { page: 2, pageSize: 1 })).items,
      ).toHaveLength(1);
    } finally {
      await clean(alice, bob);
    }
  });

  it('keeps the exact owner profile of the offer and creates it for a first-time account', async () => {
    const user = randomUUID();
    try {
      const offer = await offerOf(user, 'swsh3-136', 'holo');
      await prisma.profile.update({
        where: { id: user },
        data: { displayName: 'Ash K.', visibility: 'public' },
      });

      const read = await offers.findById(sess(user), offer.id);

      expect(read.owner).toEqual({
        id: user,
        username: 'trainer',
        visibility: 'public',
        displayName: 'Ash K.',
        avatarUrl: null,
      });
      const row = await prisma.tradeOffer.findUniqueOrThrow({
        where: { id: offer.id },
      });
      expect(row.ownerId).toBe(user);
    } finally {
      await clean(user);
    }
  });

  it('shows public offers to every account, private ones to friends only, and stops when the friendship ends', async () => {
    const [seller, stranger, friend] = [
      randomUUID(),
      randomUUID(),
      randomUUID(),
    ];
    try {
      const offer = await offerOf(seller, 'swsh3-136', 'holo');
      for (const user of [stranger, friend]) {
        await prisma.profile.create({
          data: { id: user, username: 'x', displayName: 'x' },
        });
      }
      await befriend(seller, friend);

      // Profil prive par defaut : l'inconnu ne voit rien, l'ami voit, le vendeur voit.
      expect(await idsFor(stranger)).toEqual([]);
      expect(await idsFor(friend)).toEqual([offer.id]);
      expect(await idsFor(seller)).toEqual([offer.id]);
      expect(await codeOf(offers.findById(sess(stranger), offer.id))).toBe(
        'OFFER_NOT_FOUND',
      );
      await expect(
        offers.findById(sess(friend), offer.id),
      ).resolves.toMatchObject({
        owner: { id: seller, visibility: 'private' },
      });

      await setVisibility(seller, 'public');
      expect(await idsFor(stranger)).toEqual([offer.id]);
      await expect(
        offers.findById(sess(stranger), offer.id),
      ).resolves.toMatchObject({ id: offer.id });

      await setVisibility(seller, 'private');
      await prisma.friendship.deleteMany({
        where: friendshipKey(seller, friend),
      });
      expect(await idsFor(friend)).toEqual([]);
      expect(await codeOf(offers.findById(sess(friend), offer.id))).toBe(
        'OFFER_NOT_FOUND',
      );
    } finally {
      await clean(seller, stranger, friend);
    }
  });

  it('never shows a withdrawn offer, and shows another account only the offers it can still honour', async () => {
    const [seller, buyer] = [randomUUID(), randomUUID()];
    try {
      const kept = await offerOf(seller, 'swsh3-136', 'holo', 3);
      const gone = await offerOf(seller, 'sv1-1', 'normal', 1);
      await prisma.profile.create({
        data: { id: buyer, username: 'x', displayName: 'x' },
      });
      await setVisibility(seller, 'public');
      await offers.withdraw(seller, gone.id, 1);

      expect(await idsFor(buyer)).toEqual([kept.id]);

      // Une autre offre, d'une autre quantite, dont le stock suffit : elle reste visible quand
      // la premiere devient indisponible (une branche SQL par quantite, pas de liste d'ids).
      const other = await offerOf(seller, 'sv1-1', 'holo', 2);
      expect(await idsFor(buyer)).toEqual(
        expect.arrayContaining([kept.id, other.id]),
      );

      // Le stock tombe sous la quantite offerte : le proprietaire la voit `unavailable`, les
      // autres comptes ne la voient plus (liste comme detail).
      await prisma.item.updateMany({
        where: { userId: seller, cardId: 'swsh3-136' },
        data: { quantity: 1 },
      });
      expect(await idsFor(buyer)).toEqual([other.id]);
      expect(await codeOf(offers.findById(sess(buyer), kept.id))).toBe(
        'OFFER_NOT_FOUND',
      );
      const own = await offers.list(sess(seller), { page: 1, pageSize: 20 });
      expect(own.items.map((o) => [o.id, o.status])).toEqual(
        expect.arrayContaining([
          [kept.id, 'unavailable'],
          [other.id, 'active'],
        ]),
      );
    } finally {
      await clean(seller, buyer);
    }
  });

  it('filters by card, set, name, rarity, finish, Pokedex number and owner, combined by AND', async () => {
    const [alice, bob, viewer] = [randomUUID(), randomUUID(), randomUUID()];
    try {
      const eevee = await offerOf(alice, 'swsh3-136', 'holo');
      const vmax = await offerOf(alice, 'swsh3-201', 'holo');
      const bulba = await offerOf(bob, 'sv1-1', 'normal');
      const eeveeNormal = await offerOf(bob, 'swsh3-136', 'normal');
      await prisma.profile.create({
        data: { id: viewer, username: 'x', displayName: 'x' },
      });
      await setVisibility(alice, 'public');
      await setVisibility(bob, 'public');
      const sorted = (ids: string[]) => [...ids].sort();

      expect(sorted(await idsFor(viewer))).toEqual(
        sorted([eevee.id, vmax.id, bulba.id, eeveeNormal.id]),
      );
      expect(sorted(await idsFor(viewer, { cardId: 'swsh3-136' }))).toEqual(
        sorted([eevee.id, eeveeNormal.id]),
      );
      expect(await idsFor(viewer, { setId: 'SV1' })).toEqual([bulba.id]);
      expect(sorted(await idsFor(viewer, { name: 'eEvEe' }))).toEqual(
        sorted([eevee.id, vmax.id, eeveeNormal.id]),
      );
      expect(await idsFor(viewer, { name: 'vmax' })).toEqual([vmax.id]);
      expect(await idsFor(viewer, { rarity: 'rare secret' })).toEqual([
        vmax.id,
      ]);
      expect(sorted(await idsFor(viewer, { finish: 'normal' }))).toEqual(
        sorted([bulba.id, eeveeNormal.id]),
      );
      expect(await idsFor(viewer, { nationalPokedexNumber: 1 })).toEqual([
        bulba.id,
      ]);
      expect(
        sorted(await idsFor(viewer, { nationalPokedexNumber: 133 })),
      ).toEqual(sorted([eevee.id, vmax.id, eeveeNormal.id]));
      expect(sorted(await idsFor(viewer, { ownerId: alice }))).toEqual(
        sorted([eevee.id, vmax.id]),
      );
      expect(
        await idsFor(viewer, {
          ownerId: bob,
          name: 'eevee',
          finish: 'normal',
        }),
      ).toEqual([eeveeNormal.id]);
      // Un filtre sans correspondance ne ressemble pas a l'absence de filtre.
      expect(await idsFor(viewer, { name: '%' })).toEqual([]);
      expect(await idsFor(viewer, { ownerId: randomUUID() })).toEqual([]);
      // Le numero Pokedex n'est ni un numero de collection ni un identifiant de carte.
      expect(await idsFor(viewer, { cardId: '133' })).toEqual([]);
    } finally {
      await clean(alice, bob, viewer);
    }
  });

  it('lists my own offers when ownerId is my own id, including a private profile', async () => {
    const [me, other] = [randomUUID(), randomUUID()];
    try {
      const mine = await offerOf(me, 'swsh3-136', 'holo');
      await offerOf(other, 'sv1-1', 'normal');
      await setVisibility(other, 'public');

      expect(await idsFor(me, { ownerId: me })).toEqual([mine.id]);
    } finally {
      await clean(me, other);
    }
  });

  it('matchesMyWishlist keeps the cards targeted by any goal of the account, owned or not', async () => {
    const [seller, viewer, other] = [randomUUID(), randomUUID(), randomUUID()];
    try {
      const eevee = await offerOf(seller, 'swsh3-136', 'holo');
      const bulba = await offerOf(seller, 'sv1-1', 'normal');
      await offerOf(seller, 'swsh3-201', 'holo');
      await prisma.profile.create({
        data: { id: viewer, username: 'x', displayName: 'x' },
      });
      await setVisibility(seller, 'public');
      const target = (cardId: string) => ({ cardId, targetQuantity: 1 });
      await prisma.objective.create({
        data: {
          userId: viewer,
          name: 'Souhaits',
          kind: 'wishlist',
          cards: { create: [target('swsh3-136')] },
        },
      });
      await prisma.objective.create({
        data: {
          userId: viewer,
          name: 'Perso',
          kind: 'custom',
          cards: { create: [target('sv1-1')] },
        },
      });
      // L'objectif d'un autre compte ne compte pas.
      await prisma.objective.create({
        data: {
          userId: other,
          name: 'Autre',
          kind: 'wishlist',
          cards: { create: [target('swsh3-201')] },
        },
      });

      expect(
        [...(await idsFor(viewer, { matchesMyWishlist: true }))].sort(),
      ).toEqual([eevee.id, bulba.id].sort());
      expect(
        await idsFor(viewer, { matchesMyWishlist: true, finish: 'holo' }),
      ).toEqual([eevee.id]);
      expect(await idsFor(other, { matchesMyWishlist: true })).toHaveLength(1);
      expect(await idsFor(seller, { matchesMyWishlist: true })).toEqual([]);
    } finally {
      await clean(seller, viewer, other);
    }
  });

  it('orders by creation date (newest first) then id, across accounts, one page at a time', async () => {
    const [alice, bob, viewer] = [randomUUID(), randomUUID(), randomUUID()];
    try {
      const a = await offerOf(alice, 'swsh3-136', 'holo');
      const b = await offerOf(bob, 'sv1-1', 'normal');
      const c = await offerOf(alice, 'sv1-170', 'normal');
      await prisma.profile.create({
        data: { id: viewer, username: 'x', displayName: 'x' },
      });
      await setVisibility(alice, 'public');
      await setVisibility(bob, 'public');
      const day = (n: number) => new Date(Date.UTC(2026, 10, n));
      await prisma.tradeOffer.update({
        where: { id: a.id },
        data: { createdAt: day(1) },
      });
      await prisma.tradeOffer.update({
        where: { id: b.id },
        data: { createdAt: day(3) },
      });
      await prisma.tradeOffer.update({
        where: { id: c.id },
        data: { createdAt: day(2) },
      });

      const first = await offers.list(sess(viewer), { page: 1, pageSize: 2 });
      expect(first).toMatchObject({ total: 3, page: 1, pageSize: 2 });
      expect(first.items.map((o) => o.id)).toEqual([b.id, c.id]);
      const second = await offers.list(sess(viewer), { page: 2, pageSize: 2 });
      expect(second.items.map((o) => o.id)).toEqual([a.id]);
      expect(second.total).toBe(3);

      // Meme date : l'ordre est total, par identifiant.
      await prisma.tradeOffer.updateMany({ data: { createdAt: day(5) } });
      const tied = await idsFor(viewer);
      expect(tied).toEqual([a.id, b.id, c.id].sort());
    } finally {
      await clean(alice, bob, viewer);
    }
  });

  it('shows an old offer without profile only to its owner, with a minimal owner', async () => {
    const [owner, viewer] = [randomUUID(), randomUUID()];
    try {
      const offer = await offerOf(owner, 'swsh3-136', 'holo');
      await prisma.tradeOffer.update({
        where: { id: offer.id },
        data: { ownerId: null },
      });
      await prisma.profile.update({
        where: { id: owner },
        data: { visibility: 'public' },
      });
      await prisma.profile.create({
        data: { id: viewer, username: 'x', displayName: 'x' },
      });

      expect(await idsFor(viewer)).toEqual([]);
      expect(await codeOf(offers.findById(sess(viewer), offer.id))).toBe(
        'OFFER_NOT_FOUND',
      );
      const own = await offers.findById(sess(owner, 'ash'), offer.id);
      expect(own.owner).toEqual({
        id: owner,
        username: 'ash',
        visibility: 'private',
        displayName: 'ash',
        avatarUrl: null,
      });
    } finally {
      await clean(owner, viewer);
    }
  });

  // P2A26E1-176 : le demandeur et le proprietaire d'une proposition relisent l'offre visee,
  // meme retiree ou indisponible ; tout autre compte garde la regle de visibilite (404).
  describe('reading the offer aimed at by a proposal', () => {
    const proposalOn = (
      offerId: string,
      requesterId: string,
      ownerId: string,
      status: 'pending' | 'accepted' = 'pending',
    ) =>
      prisma.tradeProposal.create({
        data: { offerId, requesterId, ownerId, quantity: 1, status },
      });

    const setup = async () => {
      const [seller, buyer, stranger] = [
        randomUUID(),
        randomUUID(),
        randomUUID(),
      ];
      // Un proprietaire prive : sans proposition, personne d'autre ne voit son offre.
      const offer = await offerOf(seller, 'swsh3-136', 'holo', 3);
      for (const id of [buyer, stranger]) {
        await prisma.profile.create({
          data: { id, username: 'x', displayName: 'x' },
        });
      }
      return { seller, buyer, stranger, offer };
    };

    it('shows a withdrawn offer to both participants, redacted, and keeps it hidden from everyone else and from the list', async () => {
      const { seller, buyer, stranger, offer } = await setup();
      try {
        await proposalOn(offer.id, buyer, seller);
        await offers.withdraw(seller, offer.id, 1);

        for (const viewer of [seller, buyer]) {
          const view = await offers.findById(sess(viewer), offer.id);
          expect(view).toMatchObject({ id: offer.id, status: 'withdrawn' });
          expect(Object.keys(view).sort()).toEqual([
            'id',
            'offeredCard',
            'owner',
            'quantity',
            'revision',
            'status',
          ]);
          expect(Object.keys(view.offeredCard).sort()).toEqual([
            'card',
            'finish',
          ]);
        }
        expect(await codeOf(offers.findById(sess(stranger), offer.id))).toBe(
          'OFFER_NOT_FOUND',
        );
        expect(await idsFor(buyer)).not.toContain(offer.id);
        expect(await idsFor(seller)).not.toContain(offer.id);
      } finally {
        await clean(seller, buyer, stranger);
      }
    });

    it('shows an unavailable offer to the requester without touching the stock, and 404 to a non-participant', async () => {
      const { seller, buyer, stranger, offer } = await setup();
      try {
        await setVisibility(seller, 'public');
        await proposalOn(offer.id, buyer, seller);
        await prisma.item.updateMany({
          where: { userId: seller, cardId: 'swsh3-136' },
          data: { quantity: 1 },
        });

        await expect(
          offers.findById(sess(buyer), offer.id),
        ).resolves.toMatchObject({ id: offer.id, status: 'unavailable' });
        expect(await codeOf(offers.findById(sess(stranger), offer.id))).toBe(
          'OFFER_NOT_FOUND',
        );
        const row = await prisma.item.findFirstOrThrow({
          where: { userId: seller, cardId: 'swsh3-136' },
        });
        expect(row.quantity).toBe(1);
      } finally {
        await clean(seller, buyer, stranger);
      }
    });

    it('still shows the offer after an accepted proposal, even withdrawn and from a private profile', async () => {
      const { seller, buyer, stranger, offer } = await setup();
      try {
        await proposalOn(offer.id, buyer, seller, 'accepted');
        await offers.withdraw(seller, offer.id, 1);

        await expect(
          offers.findById(sess(buyer), offer.id),
        ).resolves.toMatchObject({ status: 'withdrawn' });
        await expect(
          offers.findById(sess(seller), offer.id),
        ).resolves.toMatchObject({ status: 'withdrawn' });
        expect(await codeOf(offers.findById(sess(stranger), offer.id))).toBe(
          'OFFER_NOT_FOUND',
        );
      } finally {
        await clean(seller, buyer, stranger);
      }
    });
  });

  it('keeps writing reserved to the owner even when the offer is visible', async () => {
    const [seller, viewer] = [randomUUID(), randomUUID()];
    try {
      const offer = await offerOf(seller, 'swsh3-136', 'holo', 2);
      await setVisibility(seller, 'public');
      await prisma.profile.create({
        data: { id: viewer, username: 'x', displayName: 'x' },
      });

      expect(
        await codeOf(
          offers.change(sess(viewer), offer.id, {
            quantity: 1,
            expectedRevision: 1,
          }),
        ),
      ).toBe('OFFER_NOT_FOUND');
      expect(await codeOf(offers.withdraw(viewer, offer.id, 1))).toBe(
        'OFFER_NOT_FOUND',
      );
    } finally {
      await clean(seller, viewer);
    }
  });

  it('deletes the offer with its possession (cascade)', async () => {
    const user = randomUUID();
    try {
      const item = await own(user, 2);
      await offers.create(sess(user), { itemId: item.id, quantity: 1 });

      await prisma.item.delete({ where: { id: item.id } });

      expect(
        await prisma.tradeOffer.count({ where: { itemId: item.id } }),
      ).toBe(0);
    } finally {
      await clean(user);
    }
  });
});
