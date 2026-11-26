// Test contre un VRAI PostgreSQL : etat final apres les tickets P2A26E1-211 puis -212.
// La vue `collection.owned_cards` n'existe plus et catalog_sync_svc n'a AUCUN droit sur le
// schema `collection`. Ignore tant que TEST_DATABASE_URL n'est pas defini.
//
// Dans ce harnais les roles sont SUPERUSER : `has_table_privilege` repond toujours « oui ».
// On lit donc les vraies ACL (pg_namespace.nspacl, information_schema).
import { PrismaService } from '../src/prisma/prisma.service';

const describeDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;

const SYNC_ROLE = 'catalog_sync_svc';

describeDb('collection privileges against a real PostgreSQL', () => {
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

  const syncRoleExists = async (): Promise<boolean> => {
    const rows = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT count(*) AS n FROM pg_roles WHERE rolname = '${SYNC_ROLE}'`,
    );
    return Number(rows[0].n) > 0;
  };

  it('no longer has the view collection.owned_cards', async () => {
    const rows = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT count(*) AS n FROM pg_class
       WHERE relnamespace = 'collection'::regnamespace AND relname = 'owned_cards'`,
    );

    expect(Number(rows[0].n)).toBe(0);
  });

  it('gives catalog-sync no privilege on the collection schema itself (real ACL)', async () => {
    if (!(await syncRoleExists())) return; // role fourni par l'infra : absent d'une base minimale

    const schemaGrants = await prisma.$queryRawUnsafe<
      { privilege_type: string }[]
    >(
      `SELECT (a).privilege_type AS privilege_type
       FROM (SELECT aclexplode(nspacl) AS a FROM pg_namespace WHERE nspname = 'collection') x
       WHERE (a).grantee = '${SYNC_ROLE}'::regrole`,
    );

    expect(schemaGrants).toEqual([]);
  });

  it('gives catalog-sync no privilege on any table or column of the collection schema', async () => {
    if (!(await syncRoleExists())) return;

    const tableGrants = await prisma.$queryRawUnsafe<{ table_name: string }[]>(
      `SELECT table_name FROM information_schema.role_table_grants
       WHERE table_schema = 'collection' AND grantee = '${SYNC_ROLE}'`,
    );
    const columnGrants = await prisma.$queryRawUnsafe<
      { table_name: string }[]
    >(
      `SELECT table_name FROM information_schema.column_privileges
       WHERE table_schema = 'collection' AND grantee = '${SYNC_ROLE}'`,
    );

    expect(tableGrants).toEqual([]);
    expect(columnGrants).toEqual([]);
  });
});
