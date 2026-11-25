import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import { AccountPurgeModule } from '../src/account-purge/account-purge.module';
import { AccountPurgeService } from '../src/account-purge/account-purge.service';
import { PrismaService } from '../src/prisma/prisma.service';

// P2A26E1-199 : purge des données Core d'un compte supprimé, avec une vraie base PostgreSQL.
const describeDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;
// La file auth.account_deletions n'existe que si les migrations d'Auth ont été appliquées ; son
// écriture exige le rôle auth_svc (TEST_AUTH_DATABASE_URL). Sans lui, ce test-là est ignoré.
const itWithAuth = process.env.TEST_AUTH_DATABASE_URL ? it : it.skip;

// Toutes les colonnes de Core qui désignent un compte. Une nouvelle colonne de ce genre fait échouer
// le test : il faut alors l'ajouter à la purge (AccountPurgeService.purgeUser) et à cette liste.
const USER_COLUMNS = [
  'catalog.cards.owner_id',
  'collection.account_preferences.user_id',
  'collection.binders.userId',
  'collection.friend_requests.recipient_id',
  'collection.friend_requests.sender_id',
  'collection.friendships.user_high_id',
  'collection.friendships.user_low_id',
  'collection.inventory_imports.userId',
  'collection.items.userId',
  'collection.profiles.id',
  'collection.trade_offers.owner_id',
  'collection.trade_proposals.owner_id',
  'collection.trade_proposals.requester_id',
  'goals.objectives.userId',
  'history.import_events.userId',
  'history.movement_events.userId',
];

describeDb('Account purge with PostgreSQL', () => {
  let prisma: PrismaService;
  let purge: AccountPurgeService;
  const originalDatabaseUrl = process.env.DATABASE_URL;
  const a = randomUUID();
  const b = randomUUID();
  const localCard = `local-${a.slice(0, 8)}`;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const module = await Test.createTestingModule({
      imports: [AccountPurgeModule],
    }).compile();
    prisma = module.get(PrismaService);
    purge = module.get(AccountPurgeService);
  });

  afterAll(async () => {
    for (const id of [a, b]) await purge?.purgeUser(id);
    await prisma?.accountPurge.deleteMany({
      where: { userId: { in: [a, b] } },
    });
    await prisma?.$disconnect();
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
  });

  /** Un compte complet : profil, préférences, possessions, photo, classeur, objectif, historique, import. */
  async function seedAccount(userId: string, name: string, cardId: string) {
    await prisma.profile.create({
      data: {
        id: userId,
        username: name,
        displayName: name,
        visibility: 'public',
      },
    });
    await prisma.accountPreference.create({ data: { userId } });
    const item = await prisma.item.create({
      data: {
        userId,
        cardId,
        finish: 'normal',
        quantity: 2,
        imageScanned: new Uint8Array([1, 2, 3]),
        photoUpdatedAt: new Date(),
      },
    });
    const binder = await prisma.binder.create({
      data: { userId, name: `${name} binder`, complete: false },
    });
    await prisma.binderCard.create({
      data: { binderId: binder.id, itemId: item.id, cardId },
    });
    await prisma.objective.create({
      data: {
        userId,
        name: 'Wishlist',
        kind: 'wishlist',
        cards: { create: [{ cardId }] },
      },
    });
    await prisma.movementEvent.create({
      data: {
        userId,
        type: 'acquisition',
        cardId,
        finish: 'normal',
        quantityDelta: 2,
      },
    });
    const batch = await prisma.inventoryImport.create({
      data: {
        userId,
        expiresAt: new Date(Date.now() + 3600_000),
        snapshot: {},
      },
    });
    await prisma.importEvent.create({
      data: { userId, importId: batch.id, summary: {} },
    });
    return item;
  }

  async function rowsOf(userId: string) {
    const counts: Record<string, number> = {};
    for (const column of USER_COLUMNS) {
      const [schema, table, name] = column.split('.');
      const [row] = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
        `SELECT count(*) AS n FROM "${schema}"."${table}" WHERE "${name}"::text = $1`,
        userId,
      );
      counts[column] = Number(row.n);
    }
    return counts;
  }

  it('knows every column of Core that designates an account', async () => {
    const columns = await prisma.$queryRaw<{ column: string }[]>`
      SELECT table_schema || '.' || table_name || '.' || column_name AS column
      FROM information_schema.columns
      WHERE table_schema IN ('catalog', 'collection', 'goals', 'history')
        AND column_name ~* '(user|owner|requester|sender|recipient)'
        AND column_name <> 'username'
        AND table_name <> 'account_purges'
      ORDER BY 1`;
    expect(
      [...columns.map((c) => c.column), 'collection.profiles.id'].sort(),
    ).toEqual([...USER_COLUMNS].sort());
  });

  it('deletes every row of the deleted account, keeps the other account, and is idempotent', async () => {
    await prisma.card.create({
      data: {
        id: localCard,
        ownerId: a,
        name: 'Carte locale de test',
        collectionNumber: '1',
      },
    });
    const itemA = await seedAccount(a, `purge_a_${a.slice(0, 6)}`, localCard);
    const itemB = await seedAccount(b, `purge_b_${b.slice(0, 6)}`, 'swsh3-136');
    // Liens entre A et B : amitié, demande, offres croisées, propositions (dont une acceptée).
    const [low, high] = [a, b].sort();
    await prisma.friendship.create({
      data: { userLowId: low, userHighId: high },
    });
    await prisma.friendRequest.create({
      data: { senderId: b, recipientId: a, status: 'accepted' },
    });
    const offerA = await prisma.tradeOffer.create({
      data: { itemId: itemA.id, ownerId: a, quantity: 1 },
    });
    const offerB = await prisma.tradeOffer.create({
      data: { itemId: itemB.id, ownerId: b, quantity: 1 },
    });
    await prisma.tradeProposal.create({
      data: {
        offerId: offerB.id,
        requesterId: a,
        ownerId: b,
        quantity: 1,
        status: 'accepted',
        cards: {
          create: [
            {
              itemId: itemA.id,
              cardId: localCard,
              finish: 'normal',
              quantity: 1,
            },
          ],
        },
      },
    });
    await prisma.tradeProposal.create({
      data: { offerId: offerA.id, requesterId: b, ownerId: a, quantity: 1 },
    });
    const before = await rowsOf(b);

    await purge.purgeUser(a);

    expect(Object.values(await rowsOf(a)).every((n) => n === 0)).toBe(true);
    expect(
      await prisma.card.findUnique({ where: { id: localCard } }),
    ).toBeNull();
    expect(
      await prisma.accountPurge.findUnique({ where: { userId: a } }),
    ).not.toBeNull();
    // B garde tout ce qui est à lui ; seuls les liens avec A disparaissent.
    const after = await rowsOf(b);
    expect(after).toEqual({
      ...before,
      'collection.friend_requests.sender_id': 0,
      'collection.friendships.user_high_id': 0,
      'collection.friendships.user_low_id': 0,
      'collection.trade_proposals.owner_id': 0,
      'collection.trade_proposals.requester_id': 0,
    });
    expect(after['collection.items.userId']).toBe(1);
    expect(after['collection.trade_offers.owner_id']).toBe(1);
    expect(
      await prisma.card.findUnique({ where: { id: 'swsh3-136' } }),
    ).not.toBeNull();

    // Rejouer : rien à supprimer, aucune erreur.
    await expect(purge.purgeUser(a)).resolves.toBeUndefined();
  });

  itWithAuth(
    'purges each account queued by Auth once, and skips those already purged',
    async () => {
      const auth = new Pool({
        connectionString: process.env.TEST_AUTH_DATABASE_URL,
      });
      const c = randomUUID();
      try {
        await seedAccount(c, `purge_c_${c.slice(0, 6)}`, 'swsh3-136');
        await auth.query(
          'INSERT INTO auth.account_deletions (user_id) VALUES ($1)',
          [c],
        );
        const first = await purge.purgePending();
        expect(first.failed).toBe(0);
        expect(first.purged).toBeGreaterThanOrEqual(1);
        expect(Object.values(await rowsOf(c)).every((n) => n === 0)).toBe(true);
        expect(
          await prisma.accountPurge.findUnique({ where: { userId: c } }),
        ).not.toBeNull();
        expect(await purge.purgePending()).toEqual({ purged: 0, failed: 0 });
      } finally {
        await auth.query(
          'DELETE FROM auth.account_deletions WHERE user_id = $1',
          [c],
        );
        await prisma.accountPurge.deleteMany({ where: { userId: c } });
        await auth.end();
      }
    },
  );
});
