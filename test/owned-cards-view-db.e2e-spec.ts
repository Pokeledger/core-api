// Test contre un VRAI PostgreSQL : la vue `collection.owned_cards` lue par catalog-sync
// (P2A26E1-211). Ignore tant que TEST_DATABASE_URL n'est pas defini.
//
// Meme preparation que inventory-db.e2e-spec.ts. Dans ce harnais les roles sont SUPERUSER,
// donc `has_table_privilege` repond toujours « oui » : on lit les vraies ACL, et on rejoue la
// migration pour un role temporaire SANS superuser afin de prouver qu'il lit la vue et pas
// `collection.items`.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaService } from '../src/prisma/prisma.service';

const describeDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;

const MIGRATION_SQL = readFileSync(
  join(
    __dirname,
    '../prisma/migrations/20261126090000_owned_cards_view/migration.sql',
  ),
  'utf8',
);
const SYNC_ROLE = 'catalog_sync_svc';

describeDb('collection.owned_cards against a real PostgreSQL', () => {
  let prisma: PrismaService;
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(() => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    prisma = new PrismaService();
  });

  afterAll(async () => {
    await prisma.$disconnect();
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
  });

  const ownedIds = async (): Promise<string[]> => {
    const rows = await prisma.$queryRawUnsafe<{ card_id: string }[]>(
      'SELECT card_id FROM "collection"."owned_cards"',
    );
    return rows.map((row) => row.card_id);
  };

  const makeCards = async (suffix: string) => {
    const catalogA = `t211-${suffix}-a`;
    const catalogB = `t211-${suffix}-b`;
    const catalogUnowned = `t211-${suffix}-unowned`;
    const local = `t211-${suffix}-local`;
    const owner = randomUUID();
    await prisma.card.createMany({
      data: [
        { id: catalogA, name: 'T211 A' },
        { id: catalogB, name: 'T211 B' },
        { id: catalogUnowned, name: 'T211 unowned' },
        { id: local, name: 'T211 local', ownerId: owner },
      ],
    });
    return { catalogA, catalogB, catalogUnowned, local, owner };
  };

  const clean = async (suffix: string) => {
    const ids = ['a', 'b', 'unowned', 'local'].map(
      (s) => `t211-${suffix}-${s}`,
    );
    await prisma.item.deleteMany({ where: { cardId: { in: ids } } });
    await prisma.card.deleteMany({ where: { id: { in: ids } } });
  };

  it('lists each owned catalog card once, even when several accounts and finishes own it', async () => {
    const suffix = randomUUID();
    const cards = await makeCards(suffix);
    const [u1, u2, u3] = [randomUUID(), randomUUID(), randomUUID()];
    try {
      await prisma.item.createMany({
        data: [
          { userId: u1, cardId: cards.catalogA, finish: 'normal', quantity: 2 },
          { userId: u1, cardId: cards.catalogA, finish: 'holo', quantity: 1 },
          { userId: u2, cardId: cards.catalogA, finish: 'normal', quantity: 5 },
          {
            userId: u3,
            cardId: cards.catalogB,
            finish: 'reverse',
            quantity: 1,
          },
        ],
      });

      const ids = await ownedIds();

      expect(ids.filter((id) => id === cards.catalogA)).toHaveLength(1);
      expect(ids.filter((id) => id === cards.catalogB)).toHaveLength(1);
      expect(ids).not.toContain(cards.catalogUnowned);
      expect(new Set(ids).size).toBe(ids.length);
    } finally {
      await clean(suffix);
    }
  });

  it('leaves out local cards created by an account', async () => {
    const suffix = randomUUID();
    const cards = await makeCards(suffix);
    try {
      await prisma.item.create({
        data: {
          userId: cards.owner,
          cardId: cards.local,
          finish: 'normal',
          quantity: 1,
        },
      });

      expect(await ownedIds()).not.toContain(cards.local);
    } finally {
      await clean(suffix);
    }
  });

  it('drops a card from the view once nobody owns it any more', async () => {
    const suffix = randomUUID();
    const cards = await makeCards(suffix);
    try {
      await prisma.item.create({
        data: {
          userId: randomUUID(),
          cardId: cards.catalogA,
          finish: 'normal',
          quantity: 1,
        },
      });
      expect(await ownedIds()).toContain(cards.catalogA);

      await prisma.item.deleteMany({ where: { cardId: cards.catalogA } });

      expect(await ownedIds()).not.toContain(cards.catalogA);
    } finally {
      await clean(suffix);
    }
  });

  it('exposes the single column card_id, as text', async () => {
    const columns = await prisma.$queryRawUnsafe<
      { column_name: string; data_type: string }[]
    >(
      `SELECT column_name, data_type FROM information_schema.columns
       WHERE table_schema = 'collection' AND table_name = 'owned_cards'
       ORDER BY ordinal_position`,
    );

    expect(columns).toEqual([{ column_name: 'card_id', data_type: 'text' }]);
  });

  it('gives catalog-sync SELECT on the view only, with schema USAGE only (real ACLs)', async () => {
    const roleRows = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT count(*) AS n FROM pg_roles WHERE rolname = '${SYNC_ROLE}'`,
    );
    if (Number(roleRows[0].n) === 0) return; // rôle fourni par l'infra : absent d'une base minimale

    const tableGrants = await prisma.$queryRawUnsafe<
      { table_name: string; privilege_type: string }[]
    >(
      `SELECT table_name, privilege_type FROM information_schema.role_table_grants
       WHERE table_schema = 'collection' AND grantee = '${SYNC_ROLE}'`,
    );
    expect(tableGrants).toEqual([
      { table_name: 'owned_cards', privilege_type: 'SELECT' },
    ]);

    const schemaGrants = await prisma.$queryRawUnsafe<
      { privilege_type: string }[]
    >(
      `SELECT (a).privilege_type AS privilege_type
       FROM (SELECT aclexplode(nspacl) AS a FROM pg_namespace WHERE nspname = 'collection') x
       WHERE (a).grantee = '${SYNC_ROLE}'::regrole`,
    );
    expect(schemaGrants).toEqual([{ privilege_type: 'USAGE' }]);

    const columnGrants = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT count(*) AS n FROM information_schema.column_privileges
       WHERE table_schema = 'collection' AND grantee = '${SYNC_ROLE}'
         AND table_name <> 'owned_cards'`,
    );
    expect(Number(columnGrants[0].n)).toBe(0);
  });

  it('lets a plain role (no superuser) read the view but not collection.items, after the migration grants', async () => {
    const role = `t211_reader_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const suffix = randomUUID();
    const cards = await makeCards(suffix);
    // Même SQL que la migration, avec le rôle temporaire à la place de catalog_sync_svc.
    const sql = MIGRATION_SQL.replaceAll(SYNC_ROLE, role);
    try {
      await prisma.item.create({
        data: {
          userId: randomUUID(),
          cardId: cards.catalogA,
          finish: 'normal',
          quantity: 1,
        },
      });
      await prisma.$executeRawUnsafe(
        `CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOBYPASSRLS`,
      );
      await prisma.$executeRawUnsafe(sql);

      const viaRole = await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
        return tx.$queryRawUnsafe<{ card_id: string }[]>(
          'SELECT card_id FROM "collection"."owned_cards"',
        );
      });
      expect(viaRole.map((r) => r.card_id)).toContain(cards.catalogA);

      const readItems = prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
        return tx.$queryRawUnsafe('SELECT * FROM "collection"."items" LIMIT 1');
      });
      await expect(readItems).rejects.toThrow(/permission denied/i);

      const readBinders = prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
        return tx.$queryRawUnsafe(
          'SELECT * FROM "collection"."binders" LIMIT 1',
        );
      });
      await expect(readBinders).rejects.toThrow(/permission denied/i);
    } finally {
      await clean(suffix);
      await prisma.$executeRawUnsafe(`DROP OWNED BY ${role}`);
      await prisma.$executeRawUnsafe(`DROP ROLE ${role}`);
    }
  });

  it('does not fail when the catalog-sync role does not exist', async () => {
    const missing = `t211_missing_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const sql = MIGRATION_SQL.replaceAll(SYNC_ROLE, missing);

    await expect(prisma.$executeRawUnsafe(sql)).resolves.toBeDefined();
  });
});
