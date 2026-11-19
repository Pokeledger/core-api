// Test contre un VRAI PostgreSQL : amis, demandes et profils publics (P2A26E1-59).
// Ignore tant que TEST_DATABASE_URL n'est pas defini. Meme preparation que
// trade-offers-db.e2e-spec.ts. Chaque test utilise ses propres comptes (UUID neufs).
import { randomUUID } from 'node:crypto';
import { StubCatalogVerifier } from '../src/collection/catalog-verifier';
import { ItemsService } from '../src/collection/items.service';
import { FriendsService } from '../src/friends/friends.service';
import { PeopleService } from '../src/friends/people.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { ProfileDirectory } from '../src/social/profile-directory.service';
import { SocialGraphService } from '../src/social/social-graph.service';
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

describeDb('Friends and public profiles against a real PostgreSQL', () => {
  let prisma: PrismaService;
  let friends: FriendsService;
  let people: PeopleService;
  let graph: SocialGraphService;
  let directory: ProfileDirectory;
  const originalDatabaseUrl = process.env.DATABASE_URL;
  const created: string[] = [];

  beforeAll(() => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    prisma = new PrismaService();
    directory = new ProfileDirectory(prisma);
    graph = new SocialGraphService(prisma);
    friends = new FriendsService(prisma, directory);
    people = new PeopleService(prisma, graph);
  });

  afterAll(async () => {
    await prisma.profile.deleteMany({ where: { id: { in: created } } });
    await prisma.$disconnect();
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
  });

  // Un compte avec son profil ; `visibility` public ou prive.
  const account = async (
    username: string,
    visibility: 'public' | 'private' = 'public',
  ) => {
    const session = { userId: randomUUID(), username, role: 'user' as const };
    created.push(session.userId);
    await directory.ensure(session);
    await prisma.profile.update({
      where: { id: session.userId },
      data: { visibility },
    });
    return session;
  };
  const befriend = async (a: { userId: string }, b: { userId: string }) => {
    const sent = await friends.send(a as never, b.userId);
    await friends.accept(b.userId, sent.id);
  };
  const tag = () => `zq${randomUUID().slice(0, 6)}`;

  it('sends, lists and accepts a request: one friendship, listed for both sides', async () => {
    const [alice, bob] = [await account(tag()), await account(tag())];
    const sent = await friends.send(alice, bob.userId);
    expect(sent).toMatchObject({
      status: 'pending',
      sender: { id: alice.userId },
    });

    const incoming = await friends.listRequests(bob.userId, {
      direction: 'incoming',
      page: 1,
      pageSize: 20,
    });
    const outgoing = await friends.listRequests(alice.userId, {
      direction: 'outgoing',
      page: 1,
      pageSize: 20,
    });
    expect([incoming.total, outgoing.total]).toEqual([1, 1]);
    expect(await graph.relationship(alice.userId, bob.userId)).toBe('outgoing');
    expect(await graph.relationship(bob.userId, alice.userId)).toBe('incoming');

    expect(await codeOf(friends.accept(alice.userId, sent.id))).toBe(
      'FRIEND_REQUEST_NOT_FOUND',
    );
    await expect(friends.accept(bob.userId, sent.id)).resolves.toMatchObject({
      status: 'accepted',
    });
    expect(await codeOf(friends.accept(bob.userId, sent.id))).toBe(
      'INVALID_TRANSITION',
    );
    expect(await codeOf(friends.reject(bob.userId, sent.id))).toBe(
      'INVALID_TRANSITION',
    );

    const rows = await prisma.friendship.count({
      where: { userLowId: { in: [alice.userId, bob.userId] } },
    });
    expect(rows).toBe(1);
    const mine = await friends.listFriends(alice.userId, {
      page: 1,
      pageSize: 20,
    });
    const theirs = await friends.listFriends(bob.userId, {
      page: 1,
      pageSize: 20,
    });
    expect(mine.items.map((p) => p.id)).toEqual([bob.userId]);
    expect(theirs.items.map((p) => p.id)).toEqual([alice.userId]);
    expect(
      (
        await friends.listRequests(bob.userId, {
          direction: 'incoming',
          page: 1,
          pageSize: 20,
        })
      ).total,
    ).toBe(0);
  });

  it('refuses a second request: already pending in either direction, or already friends', async () => {
    const [alice, bob, carol] = [
      await account(tag()),
      await account(tag()),
      await account(tag()),
    ];
    await friends.send(alice, bob.userId);
    expect(await codeOf(friends.send(alice, bob.userId))).toBe(
      'FRIEND_REQUEST_ALREADY_EXISTS',
    );
    expect(await codeOf(friends.send(bob, alice.userId))).toBe(
      'FRIEND_REQUEST_ALREADY_EXISTS',
    );
    await befriend(alice, carol);
    expect(await codeOf(friends.send(carol, alice.userId))).toBe(
      'FRIEND_REQUEST_ALREADY_EXISTS',
    );
    expect(await codeOf(friends.send(alice, alice.userId))).toBe(
      'VALIDATION_FAILED',
    );
    expect(await codeOf(friends.send(alice, randomUUID()))).toBe(
      'PROFILE_NOT_FOUND',
    );
  });

  it('keeps one pending request when five identical requests race', async () => {
    const [alice, bob] = [await account(tag()), await account(tag())];
    const results = await Promise.all(
      Array.from({ length: 5 }, () => codeOf(friends.send(alice, bob.userId))),
    );
    expect(results.filter((r) => r === 'no error')).toHaveLength(1);
    expect(
      results.filter((r) => r === 'FRIEND_REQUEST_ALREADY_EXISTS'),
    ).toHaveLength(4);
    const pending = await prisma.friendRequest.count({
      where: { status: 'pending', senderId: alice.userId },
    });
    expect(pending).toBe(1);
  });

  it('keeps one pending request when both sides send at the same time', async () => {
    const [alice, bob] = [await account(tag()), await account(tag())];
    const results = await Promise.all([
      codeOf(friends.send(alice, bob.userId)),
      codeOf(friends.send(bob, alice.userId)),
    ]);
    expect(results.filter((r) => r === 'no error')).toHaveLength(1);
    const pending = await prisma.friendRequest.count({
      where: {
        status: 'pending',
        senderId: { in: [alice.userId, bob.userId] },
      },
    });
    expect(pending).toBe(1);
  });

  it('creates one friendship when the same request is accepted twice at once', async () => {
    const [alice, bob] = [await account(tag()), await account(tag())];
    const sent = await friends.send(alice, bob.userId);
    const results = await Promise.all([
      codeOf(friends.accept(bob.userId, sent.id)),
      codeOf(friends.accept(bob.userId, sent.id)),
    ]);
    expect(results.filter((r) => r === 'no error')).toHaveLength(1);
    expect(results.filter((r) => r === 'INVALID_TRANSITION')).toHaveLength(1);
    expect(
      await prisma.friendship.count({
        where: { userLowId: { in: [alice.userId, bob.userId] } },
      }),
    ).toBe(1);
  });

  it('removes a friend, then allows a new request; a non friend is FRIEND_NOT_FOUND', async () => {
    const [alice, bob] = [await account(tag()), await account(tag())];
    await befriend(alice, bob);
    await expect(
      friends.removeFriend(bob.userId, alice.userId),
    ).resolves.toEqual({
      id: alice.userId,
    });
    expect(await codeOf(friends.removeFriend(alice.userId, bob.userId))).toBe(
      'FRIEND_NOT_FOUND',
    );
    expect(await graph.areFriends(alice.userId, bob.userId)).toBe(false);
    await expect(friends.send(alice, bob.userId)).resolves.toMatchObject({
      status: 'pending',
    });
  });

  it('lists friends by lowercase username, then id, with a stable page split', async () => {
    const me = await account(tag());
    const prefix = tag();
    const names = [`${prefix}b`, `${prefix}A`, `${prefix}c`];
    const others = [];
    for (const name of names) others.push(await account(name));
    for (const other of others) await befriend(me, other);

    const first = await friends.listFriends(me.userId, {
      page: 1,
      pageSize: 2,
    });
    const second = await friends.listFriends(me.userId, {
      page: 2,
      pageSize: 2,
    });
    expect(first.total).toBe(3);
    expect(first.items.map((p) => p.username)).toEqual([
      `${prefix}A`,
      `${prefix}b`,
    ]);
    expect(second.items.map((p) => p.username)).toEqual([`${prefix}c`]);
  });

  describe('search and visibility', () => {
    it('matches a substring without case, never the caller, exact name first', async () => {
      const prefix = tag();
      const me = await account(`${prefix}me`);
      const exact = await account(prefix);
      const lower = await account(`${prefix}a`);
      const upper = await account(`x${prefix.toUpperCase()}`);
      const other = await account(`${prefix}b`);
      await account(tag()); // sans rapport

      const page = await people.search(me.userId, {
        username: prefix,
        page: 1,
        pageSize: 20,
      });

      // minuscules : `prefix`, `xPREFIX` (x < z), `prefixa`, `prefixb`
      expect(page.items.map((i) => i.profile.id)).toEqual([
        exact.userId,
        upper.userId,
        lower.userId,
        other.userId,
      ]);
      expect(page.total).toBe(4);
      expect(page.items.map((i) => i.profile.id)).not.toContain(me.userId);
    });

    it('orders by lowercase username then id, splits pages, and treats % and _ as plain text', async () => {
      const prefix = tag();
      const me = await account(tag());
      const a = await account(`${prefix}B`);
      const b = await account(`${prefix}a`);
      await account(`${prefix}%x`);

      const first = await people.search(me.userId, {
        username: prefix,
        page: 1,
        pageSize: 2,
      });
      const second = await people.search(me.userId, {
        username: prefix,
        page: 2,
        pageSize: 2,
      });
      expect(first.total).toBe(3);
      expect(first.items.map((i) => i.profile.username)).toEqual([
        `${prefix}%x`,
        `${prefix}a`,
      ]);
      expect(second.items.map((i) => i.profile.id)).toEqual([a.userId]);
      expect(b.userId).toBeDefined();

      const percent = await people.search(me.userId, {
        username: '%',
        page: 1,
        pageSize: 20,
      });
      expect(percent.items.every((i) => i.profile.username.includes('%'))).toBe(
        true,
      );
      const underscore = await people.search(me.userId, {
        username: '_',
        page: 1,
        pageSize: 20,
      });
      expect(
        underscore.items.every((i) => i.profile.username.includes('_')),
      ).toBe(true);
    });

    it('reports canView and relationship (none, outgoing, incoming, friend)', async () => {
      const prefix = tag();
      const me = await account(tag());
      const stranger = await account(`${prefix}1`, 'private');
      const asked = await account(`${prefix}2`, 'private');
      const asking = await account(`${prefix}3`, 'public');
      const friend = await account(`${prefix}4`, 'private');
      await friends.send(me, asked.userId);
      await friends.send(asking, me.userId);
      await befriend(me, friend);

      const page = await people.search(me.userId, {
        username: prefix,
        page: 1,
        pageSize: 20,
      });
      const byId = new Map(page.items.map((i) => [i.profile.id, i]));
      expect(byId.get(stranger.userId)).toMatchObject({
        canView: false,
        relationship: 'none',
      });
      expect(byId.get(asked.userId)).toMatchObject({
        canView: false,
        relationship: 'outgoing',
      });
      expect(byId.get(asking.userId)).toMatchObject({
        canView: true,
        relationship: 'incoming',
      });
      expect(byId.get(friend.userId)).toMatchObject({
        canView: true,
        relationship: 'friend',
      });
    });

    it('answers an empty page for an empty search', async () => {
      const me = await account(tag());
      await expect(
        people.search(me.userId, { username: '', page: 1, pageSize: 20 }),
      ).resolves.toMatchObject({ items: [], total: 0 });
    });

    it('reads a public profile, hides a private one from a non friend, shows it to a friend', async () => {
      const me = await account(tag());
      const open = await account(tag(), 'public');
      const closed = await account(tag(), 'private');

      await expect(people.read(me.userId, open.userId)).resolves.toMatchObject({
        id: open.userId,
        visibility: 'public',
      });
      expect(await codeOf(people.read(me.userId, closed.userId))).toBe(
        'PROFILE_NOT_FOUND',
      );
      expect(await codeOf(people.read(me.userId, randomUUID()))).toBe(
        'PROFILE_NOT_FOUND',
      );
      await expect(
        people.read(closed.userId, closed.userId),
      ).resolves.toMatchObject({
        id: closed.userId,
      });
      await befriend(me, closed);
      await expect(
        people.read(me.userId, closed.userId),
      ).resolves.toMatchObject({
        id: closed.userId,
      });
    });
  });

  it('fills owner_id on offers created before the profile, and leaves other accounts alone', async () => {
    const items = new ItemsService(prisma, new StubCatalogVerifier());
    const offers = new TradeOffersService(prisma);
    const owner = {
      userId: randomUUID(),
      username: tag(),
      role: 'user' as const,
    };
    const stranger = {
      userId: randomUUID(),
      username: tag(),
      role: 'user' as const,
    };
    created.push(owner.userId, stranger.userId);
    const ownItem = await items.add(owner.userId, {
      cardId: 'swsh3-136',
      finish: 'normal',
      quantity: 1,
      scanned: false,
    });
    const otherItem = await items.add(stranger.userId, {
      cardId: 'swsh3-136',
      finish: 'reverse',
      quantity: 1,
      scanned: false,
    });
    try {
      const ownOffer = await offers.create(owner.userId, {
        itemId: Number(ownItem.item.id),
        quantity: 1,
      });
      const otherOffer = await offers.create(stranger.userId, {
        itemId: Number(otherItem.item.id),
        quantity: 1,
      });
      const ownerIdOf = (id: string) =>
        prisma.tradeOffer
          .findUnique({ where: { id }, select: { ownerId: true } })
          .then((row) => row?.ownerId ?? null);

      expect(await ownerIdOf(ownOffer.id)).toBeNull();
      await directory.ensure(owner);
      expect(await ownerIdOf(ownOffer.id)).toBe(owner.userId);
      expect(await ownerIdOf(otherOffer.id)).toBeNull();

      await directory.ensure(owner);
      expect(await ownerIdOf(ownOffer.id)).toBe(owner.userId);
    } finally {
      await prisma.item.deleteMany({
        where: { userId: { in: [owner.userId, stranger.userId] } },
      });
    }
  });

  it('hides the private offers of a former friend as soon as the friendship ends', async () => {
    const items = new ItemsService(prisma, new StubCatalogVerifier());
    const offers = new TradeOffersService(prisma);
    const [owner, viewer] = [
      await account(tag(), 'private'),
      await account(tag()),
    ];
    const added = await items.add(owner.userId, {
      cardId: 'swsh3-136',
      finish: 'holo',
      quantity: 2,
      scanned: false,
    });
    try {
      const offer = await offers.create(owner.userId, {
        itemId: Number(added.item.id),
        quantity: 1,
      });
      // Le service des offres (163) ne remplit pas encore `owner_id` : on le pose ici, comme
      // le fera le ticket 163 une fois fusionne. Sans lui, une offre n'est vue que de son proprietaire.
      await prisma.tradeOffer.update({
        where: { id: offer.id },
        data: { ownerId: owner.userId },
      });
      const visible = async () =>
        (
          await prisma.tradeOffer.findMany({
            where: {
              id: offer.id,
              ...(await graph.visibleOffersWhere(viewer.userId)),
            },
            select: { id: true },
          })
        ).length;

      expect(await visible()).toBe(0);
      await befriend(owner, viewer);
      expect(await visible()).toBe(1);
      await friends.removeFriend(viewer.userId, owner.userId);
      expect(await visible()).toBe(0);
    } finally {
      await prisma.item.deleteMany({ where: { userId: owner.userId } });
    }
  });
});
