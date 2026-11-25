// Test contre un VRAI PostgreSQL : les propositions d'echange et le contact (P2A26E1-166 a 169).
// Ignore tant que TEST_DATABASE_URL n'est pas defini. Meme preparation que
// inventory-db.e2e-spec.ts (catalogue de test, puis les migrations de ce depot). Chaque test
// cree ses propres comptes (profils) et possessions.
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../src/prisma/prisma.service';
import { ProfileDirectory } from '../src/social/profile-directory.service';
import {
  SocialGraphService,
  friendshipKey,
} from '../src/social/social-graph.service';
import { TradeProposalsService } from '../src/trade-proposals/trade-proposals.service';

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

describeDb('Trade proposals against a real PostgreSQL', () => {
  let prisma: PrismaService;
  let proposals: TradeProposalsService;
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(() => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    prisma = new PrismaService();
    proposals = new TradeProposalsService(
      prisma,
      new ProfileDirectory(prisma),
      new SocialGraphService(prisma),
    );
  });

  afterAll(async () => {
    await prisma.$disconnect();
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
  });

  interface Account {
    userId: string;
    username: string;
    role: 'user';
  }

  const account = async (
    visibility: 'public' | 'private' = 'public',
    contactMessage: string | null = null,
  ): Promise<Account> => {
    const userId = randomUUID();
    const username = `u${userId.slice(0, 8)}`;
    await prisma.profile.create({
      data: {
        id: userId,
        username,
        displayName: username,
        visibility,
        contactMessage,
      },
    });
    return { userId, username, role: 'user' };
  };

  const own = (
    user: Account,
    quantity: number,
    finish: 'holo' | 'normal' | 'reverse' = 'holo',
    cardId = 'swsh3-136',
  ) =>
    prisma.item.create({
      data: { userId: user.userId, cardId, finish, quantity },
    });

  // Une offre active du proprietaire sur une possession (le profil proprietaire est renseigne).
  const offering = async (owner: Account, quantity = 3, stock = 5) => {
    const item = await own(owner, stock, 'holo', 'swsh3-201');
    const offer = await prisma.tradeOffer.create({
      data: { itemId: item.id, ownerId: owner.userId, quantity },
    });
    return { item, offer };
  };

  const stockOf = async (...users: Account[]) =>
    (
      await prisma.item.findMany({
        where: { userId: { in: users.map((u) => u.userId) } },
        orderBy: { id: 'asc' },
        select: { id: true, quantity: true, finish: true, cardId: true },
      })
    ).map((row) => ({ ...row }));

  const clean = async (...users: Account[]) => {
    const ids = users.map((u) => u.userId);
    await prisma.item.deleteMany({ where: { userId: { in: ids } } });
    await prisma.profile.deleteMany({ where: { id: { in: ids } } });
  };

  it('creates with and without cards in return, and never shows a possession id', async () => {
    const [alice, bob] = [await account(), await account()];
    try {
      const { offer } = await offering(bob);
      const mine = await own(alice, 3, 'holo');

      const simple = await proposals.create(alice, {
        offerId: offer.id,
        quantity: 2,
        offeredItems: [],
      });
      expect(simple).toMatchObject({
        offerId: offer.id,
        quantity: 2,
        status: 'pending',
        revision: 1,
        offeredCards: [],
        requester: { id: alice.userId, username: alice.username },
        owner: { id: bob.userId, username: bob.username },
      });

      const swap = await proposals.create(alice, {
        offerId: offer.id,
        quantity: 1,
        offeredItems: [{ itemId: mine.id, quantity: 2 }],
      });
      expect(swap.offeredCards).toEqual([
        expect.objectContaining({
          finish: 'holo',
          quantity: 2,
          card: expect.objectContaining({ id: 'swsh3-136' }),
        }),
      ]);
      const json = JSON.stringify(swap);
      expect(json).not.toContain('itemId');
      expect(json).not.toContain('contactMessage');
      expect(json).not.toContain('imageScanned');
      const stored = await prisma.tradeProposalCard.findMany({
        where: { proposalId: swap.id },
      });
      expect(stored).toEqual([
        expect.objectContaining({ itemId: mine.id, cardId: 'swsh3-136' }),
      ]);
    } finally {
      await clean(alice, bob);
    }
  });

  it('refuses a possession of someone else, above the stock, personal or twice, and own and withdrawn offers', async () => {
    const [alice, bob, carol] = [
      await account(),
      await account(),
      await account(),
    ];
    const personalCardId = `local-${randomUUID()}`;
    try {
      const { offer } = await offering(bob);
      const mine = await own(alice, 2);
      const theirs = await own(carol, 2);
      await prisma.card.create({
        data: { id: personalCardId, name: 'Mine', ownerId: alice.userId },
      });
      const personal = await own(alice, 1, 'normal', personalCardId);
      const base = { offerId: offer.id, quantity: 1 };

      for (const offeredItems of [
        [{ itemId: theirs.id, quantity: 1 }],
        [{ itemId: mine.id, quantity: 3 }],
        [{ itemId: personal.id, quantity: 1 }],
        [{ itemId: 999_999_999, quantity: 1 }],
      ]) {
        expect(
          await codeOf(proposals.create(alice, { ...base, offeredItems })),
        ).toBe('OFFER_UNAVAILABLE');
      }
      expect(
        await codeOf(
          proposals.create(alice, { ...base, quantity: 4, offeredItems: [] }),
        ),
      ).toBe('OFFER_UNAVAILABLE');
      expect(
        await codeOf(proposals.create(bob, { ...base, offeredItems: [] })),
      ).toBe('VALIDATION_FAILED');
      await prisma.tradeOffer.update({
        where: { id: offer.id },
        data: { status: 'withdrawn' },
      });
      expect(
        await codeOf(proposals.create(alice, { ...base, offeredItems: [] })),
      ).toBe('OFFER_UNAVAILABLE');
      expect(
        await prisma.tradeProposal.count({
          where: { requesterId: alice.userId },
        }),
      ).toBe(0);
    } finally {
      await clean(alice, bob, carol);
      await prisma.card.deleteMany({ where: { id: personalCardId } });
    }
  });

  it('shows the offer of a private profile to its friends only, and of a public one to everyone', async () => {
    const [alice, shy, open] = [
      await account(),
      await account('private'),
      await account('public'),
    ];
    try {
      const hidden = (await offering(shy)).offer;
      const shown = (await offering(open)).offer;
      const input = { quantity: 1, offeredItems: [] };

      expect(
        await codeOf(proposals.create(alice, { ...input, offerId: hidden.id })),
      ).toBe('OFFER_NOT_FOUND');
      await expect(
        proposals.create(alice, { ...input, offerId: shown.id }),
      ).resolves.toMatchObject({ status: 'pending' });

      await prisma.friendship.create({
        data: friendshipKey(alice.userId, shy.userId),
      });
      await expect(
        proposals.create(alice, { ...input, offerId: hidden.id }),
      ).resolves.toMatchObject({
        owner: { id: shy.userId, visibility: 'private' },
      });
    } finally {
      await clean(alice, shy, open);
    }
  });

  it('lists received and sent proposals for participants only, with the status filter', async () => {
    const [alice, bob, carol] = [
      await account(),
      await account(),
      await account(),
    ];
    try {
      const { offer } = await offering(bob);
      const first = await proposals.create(alice, {
        offerId: offer.id,
        quantity: 1,
        offeredItems: [],
      });
      const second = await proposals.create(alice, {
        offerId: offer.id,
        quantity: 2,
        offeredItems: [],
      });
      await proposals.transition(bob.userId, first.id, 'reject', 1);

      const page = { page: 1, pageSize: 20 };
      const sent = await proposals.list(alice.userId, {
        direction: 'outgoing',
        ...page,
      });
      expect(sent.total).toBe(2);
      expect(new Set(sent.items.map((p) => p.id))).toEqual(
        new Set([first.id, second.id]),
      );
      expect(
        (
          await proposals.list(bob.userId, {
            direction: 'incoming',
            status: 'pending',
            ...page,
          })
        ).items.map((p) => p.id),
      ).toEqual([second.id]);
      expect(
        (await proposals.list(bob.userId, { direction: 'outgoing', ...page }))
          .total,
      ).toBe(0);
      expect(
        (await proposals.list(carol.userId, { direction: 'incoming', ...page }))
          .total,
      ).toBe(0);
      expect(
        (
          await proposals.list(bob.userId, {
            direction: 'incoming',
            status: 'completed',
            ...page,
          })
        ).total,
      ).toBe(0);
      expect(await codeOf(proposals.findById(carol.userId, first.id))).toBe(
        'PROPOSAL_NOT_FOUND',
      );
      await expect(
        proposals.findById(bob.userId, first.id),
      ).resolves.toMatchObject({ id: first.id, status: 'rejected' });
    } finally {
      await clean(alice, bob, carol);
    }
  });

  it('follows the transitions and revisions, and never changes a stock', async () => {
    const [alice, bob] = [await account(), await account()];
    try {
      const { offer } = await offering(bob);
      const mine = await own(alice, 3, 'reverse');
      const before = await stockOf(alice, bob);
      const created = await proposals.create(alice, {
        offerId: offer.id,
        quantity: 2,
        offeredItems: [{ itemId: mine.id, quantity: 2 }],
      });

      // pas au bon role / pas au bon etat
      expect(
        await codeOf(
          proposals.transition(alice.userId, created.id, 'accept', 1),
        ),
      ).toBe('INVALID_TRANSITION');
      expect(
        await codeOf(proposals.transition(bob.userId, created.id, 'cancel', 1)),
      ).toBe('INVALID_TRANSITION');
      expect(
        await codeOf(proposals.transition(bob.userId, created.id, 'accept', 9)),
      ).toBe('REVISION_CONFLICT');

      const accepted = await proposals.transition(
        bob.userId,
        created.id,
        'accept',
        1,
      );
      expect(accepted).toMatchObject({ status: 'accepted', revision: 2 });
      expect(accepted.offeredCards).toHaveLength(1);
      expect(
        await codeOf(proposals.transition(bob.userId, created.id, 'reject', 2)),
      ).toBe('INVALID_TRANSITION');
      expect(
        await codeOf(proposals.transition(bob.userId, created.id, 'accept', 1)),
      ).toBe('REVISION_CONFLICT');

      const cancelled = await proposals.transition(
        alice.userId,
        created.id,
        'cancel',
        2,
      );
      expect(cancelled).toMatchObject({ status: 'cancelled', revision: 3 });
      expect(
        await codeOf(
          proposals.transition(alice.userId, created.id, 'cancel', 3),
        ),
      ).toBe('INVALID_TRANSITION');

      expect(await stockOf(alice, bob)).toEqual(before);
    } finally {
      await clean(alice, bob);
    }
  });

  it('completes an accepted proposal once, for a participant only, and never changes a stock', async () => {
    const [alice, bob, carol] = [
      await account(),
      await account(),
      await account(),
    ];
    try {
      const { offer } = await offering(bob);
      const mine = await own(alice, 3, 'reverse');
      const before = await stockOf(alice, bob);
      const created = await proposals.create(alice, {
        offerId: offer.id,
        quantity: 2,
        offeredItems: [{ itemId: mine.id, quantity: 2 }],
      });

      // pas encore acceptee : personne ne peut terminer
      for (const user of [alice, bob]) {
        expect(
          await codeOf(
            proposals.transition(user.userId, created.id, 'complete', 1),
          ),
        ).toBe('INVALID_TRANSITION');
      }
      await proposals.transition(bob.userId, created.id, 'accept', 1);

      // un tiers ne voit pas la proposition ; une revision perimee est refusee
      expect(
        await codeOf(
          proposals.transition(carol.userId, created.id, 'complete', 2),
        ),
      ).toBe('PROPOSAL_NOT_FOUND');
      expect(
        await codeOf(
          proposals.transition(alice.userId, created.id, 'complete', 1),
        ),
      ).toBe('REVISION_CONFLICT');

      const done = await proposals.transition(
        alice.userId,
        created.id,
        'complete',
        2,
      );
      expect(done).toMatchObject({ status: 'completed', revision: 3 });
      expect(done.offeredCards).toHaveLength(1);

      // repetition (meme participant ou l'autre) : erreur claire, rien ne change
      for (const user of [alice, bob]) {
        expect(
          await codeOf(
            proposals.transition(user.userId, created.id, 'complete', 3),
          ),
        ).toBe('INVALID_TRANSITION');
        expect(
          await codeOf(
            proposals.transition(user.userId, created.id, 'cancel', 3),
          ),
        ).toBe('INVALID_TRANSITION');
      }
      expect(
        await codeOf(
          proposals.transition(bob.userId, created.id, 'complete', 2),
        ),
      ).toBe('REVISION_CONFLICT');
      expect(await codeOf(proposals.contact(alice.userId, created.id))).toBe(
        'CONTACT_NOT_AVAILABLE',
      );

      const sent = await proposals.list(alice.userId, {
        direction: 'outgoing',
        status: 'completed',
        page: 1,
        pageSize: 20,
      });
      expect(sent.items.map((p) => p.id)).toEqual([created.id]);
      expect(
        (
          await proposals.list(bob.userId, {
            direction: 'incoming',
            status: 'accepted',
            page: 1,
            pageSize: 20,
          })
        ).total,
      ).toBe(0);
      expect(await stockOf(alice, bob)).toEqual(before);
    } finally {
      await clean(alice, bob, carol);
    }
  });

  it('lets exactly one of two simultaneous completions win, and one of complete and cancel', async () => {
    const [alice, bob] = [await account(), await account()];
    try {
      const { offer } = await offering(bob);
      for (let round = 0; round < 5; round += 1) {
        const created = await proposals.create(alice, {
          offerId: offer.id,
          quantity: 1,
          offeredItems: [],
        });
        await proposals.transition(bob.userId, created.id, 'accept', 1);
        const both = await Promise.all([
          codeOf(proposals.transition(alice.userId, created.id, 'complete', 2)),
          codeOf(proposals.transition(bob.userId, created.id, 'complete', 2)),
        ]);
        expect(both.filter((r) => r === 'no error')).toHaveLength(1);
        expect(both.filter((r) => r === 'REVISION_CONFLICT')).toHaveLength(1);
        const final = await prisma.tradeProposal.findUniqueOrThrow({
          where: { id: created.id },
        });
        expect(final).toMatchObject({ status: 'completed', revision: 3 });
      }
      const created = await proposals.create(alice, {
        offerId: offer.id,
        quantity: 1,
        offeredItems: [],
      });
      await proposals.transition(bob.userId, created.id, 'accept', 1);
      const race = await Promise.all([
        codeOf(proposals.transition(alice.userId, created.id, 'complete', 2)),
        codeOf(proposals.transition(bob.userId, created.id, 'cancel', 2)),
      ]);
      expect(race.filter((r) => r === 'no error')).toHaveLength(1);
      expect(race.filter((r) => r === 'REVISION_CONFLICT')).toHaveLength(1);
    } finally {
      await clean(alice, bob);
    }
  });

  it('lets the owner cancel an accepted proposal, and refuse a pending one', async () => {
    const [alice, bob] = [await account(), await account()];
    try {
      const { offer } = await offering(bob);
      const p1 = await proposals.create(alice, {
        offerId: offer.id,
        quantity: 1,
        offeredItems: [],
      });
      const p2 = await proposals.create(alice, {
        offerId: offer.id,
        quantity: 1,
        offeredItems: [],
      });
      await expect(
        proposals.transition(bob.userId, p1.id, 'reject', 1),
      ).resolves.toMatchObject({ status: 'rejected', revision: 2 });
      await proposals.transition(bob.userId, p2.id, 'accept', 1);
      await expect(
        proposals.transition(bob.userId, p2.id, 'cancel', 2),
      ).resolves.toMatchObject({ status: 'cancelled' });
    } finally {
      await clean(alice, bob);
    }
  });

  it('refuses the acceptance when the owner stock falls or the offer is withdrawn', async () => {
    const [alice, bob] = [await account(), await account()];
    try {
      const { item, offer } = await offering(bob, 3, 5);
      const stockDrop = await proposals.create(alice, {
        offerId: offer.id,
        quantity: 3,
        offeredItems: [],
      });
      await prisma.item.update({
        where: { id: item.id },
        data: { quantity: 2 },
      });
      expect(
        await codeOf(
          proposals.transition(bob.userId, stockDrop.id, 'accept', 1),
        ),
      ).toBe('OFFER_UNAVAILABLE');
      await expect(
        proposals.findById(bob.userId, stockDrop.id),
      ).resolves.toMatchObject({ status: 'pending', revision: 1 });

      await prisma.item.update({
        where: { id: item.id },
        data: { quantity: 5 },
      });
      const withdrawn = await proposals.create(alice, {
        offerId: offer.id,
        quantity: 1,
        offeredItems: [],
      });
      await prisma.tradeOffer.update({
        where: { id: offer.id },
        data: { status: 'withdrawn' },
      });
      expect(
        await codeOf(
          proposals.transition(bob.userId, withdrawn.id, 'accept', 1),
        ),
      ).toBe('OFFER_UNAVAILABLE');
      // refuser reste possible : seule l'acceptation relit le stock
      await expect(
        proposals.transition(bob.userId, withdrawn.id, 'reject', 1),
      ).resolves.toMatchObject({ status: 'rejected' });
    } finally {
      await clean(alice, bob);
    }
  });

  it('refuses the acceptance when the requester card is gone, too few, or its finish changed', async () => {
    const [alice, bob] = [await account(), await account()];
    try {
      const { offer } = await offering(bob);
      const mine = await own(alice, 3, 'holo');
      const make = () =>
        proposals.create(alice, {
          offerId: offer.id,
          quantity: 1,
          offeredItems: [{ itemId: mine.id, quantity: 2 }],
        });

      const tooFew = await make();
      await prisma.item.update({
        where: { id: mine.id },
        data: { quantity: 1 },
      });
      expect(
        await codeOf(proposals.transition(bob.userId, tooFew.id, 'accept', 1)),
      ).toBe('OFFER_UNAVAILABLE');

      await prisma.item.update({
        where: { id: mine.id },
        data: { quantity: 3 },
      });
      const finish = await make();
      await prisma.item.update({
        where: { id: mine.id },
        data: { finish: 'normal' },
      });
      expect(
        await codeOf(proposals.transition(bob.userId, finish.id, 'accept', 1)),
      ).toBe('OFFER_UNAVAILABLE');

      await prisma.item.update({
        where: { id: mine.id },
        data: { finish: 'holo' },
      });
      const ok = await make();
      await expect(
        proposals.transition(bob.userId, ok.id, 'accept', 1),
      ).resolves.toMatchObject({ status: 'accepted' });

      const removed = await make();
      await prisma.item.delete({ where: { id: mine.id } });
      expect(
        await codeOf(proposals.transition(bob.userId, removed.id, 'accept', 1)),
      ).toBe('OFFER_UNAVAILABLE');
    } finally {
      await clean(alice, bob);
    }
  });

  it('shares the contact of both participants only once accepted', async () => {
    const [alice, bob, carol] = [
      await account('public', null),
      await account('public', 'Discord bob#1'),
      await account(),
    ];
    try {
      const { offer } = await offering(bob);
      const created = await proposals.create(alice, {
        offerId: offer.id,
        quantity: 1,
        offeredItems: [],
      });

      expect(await codeOf(proposals.contact(alice.userId, created.id))).toBe(
        'CONTACT_NOT_AVAILABLE',
      );
      await proposals.transition(bob.userId, created.id, 'accept', 1);

      const expected = {
        participants: [
          {
            profileId: alice.userId,
            username: alice.username,
            contactMessage: null,
          },
          {
            profileId: bob.userId,
            username: bob.username,
            contactMessage: 'Discord bob#1',
          },
        ],
      };
      await expect(
        proposals.contact(alice.userId, created.id),
      ).resolves.toEqual(expected);
      await expect(proposals.contact(bob.userId, created.id)).resolves.toEqual(
        expected,
      );
      expect(await codeOf(proposals.contact(carol.userId, created.id))).toBe(
        'PROPOSAL_NOT_FOUND',
      );

      await proposals.transition(alice.userId, created.id, 'cancel', 2);
      expect(await codeOf(proposals.contact(alice.userId, created.id))).toBe(
        'CONTACT_NOT_AVAILABLE',
      );
    } finally {
      await clean(alice, bob, carol);
    }
  });

  it('lets exactly one of a simultaneous accept and cancel win, without a 500', async () => {
    const [alice, bob] = [await account(), await account()];
    try {
      const { offer } = await offering(bob);
      for (let round = 0; round < 5; round += 1) {
        const created = await proposals.create(alice, {
          offerId: offer.id,
          quantity: 1,
          offeredItems: [],
        });
        const results = await Promise.all([
          codeOf(proposals.transition(bob.userId, created.id, 'accept', 1)),
          codeOf(proposals.transition(alice.userId, created.id, 'cancel', 1)),
        ]);
        expect(results.filter((r) => r === 'no error')).toHaveLength(1);
        expect(results.filter((r) => r === 'REVISION_CONFLICT')).toHaveLength(
          1,
        );
        const final = await prisma.tradeProposal.findUniqueOrThrow({
          where: { id: created.id },
        });
        expect(final.revision).toBe(2);
        expect(['accepted', 'cancelled']).toContain(final.status);
      }
    } finally {
      await clean(alice, bob);
    }
  });

  it('accepts a proposal once when the owner taps twice, and creates five simultaneous requests cleanly', async () => {
    const [alice, bob] = [await account(), await account()];
    try {
      const { offer } = await offering(bob);
      const created = await proposals.create(alice, {
        offerId: offer.id,
        quantity: 1,
        offeredItems: [],
      });
      const twice = await Promise.all([
        codeOf(proposals.transition(bob.userId, created.id, 'accept', 1)),
        codeOf(proposals.transition(bob.userId, created.id, 'accept', 1)),
      ]);
      expect(twice.filter((r) => r === 'no error')).toHaveLength(1);
      expect(twice.filter((r) => r === 'REVISION_CONFLICT')).toHaveLength(1);

      const burst = await Promise.all(
        Array.from({ length: 5 }, () =>
          codeOf(
            proposals.create(alice, {
              offerId: offer.id,
              quantity: 1,
              offeredItems: [],
            }),
          ),
        ),
      );
      expect(burst).toEqual(Array(5).fill('no error'));
    } finally {
      await clean(alice, bob);
    }
  });
});
