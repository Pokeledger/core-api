// Test contre un VRAI PostgreSQL : GET /sets (date de sortie, tri, filtre par nom) lit
// `catalog.sets`. Ignore tant que TEST_DATABASE_URL n'est pas defini.
//
// Meme preparation que pokemon-db.e2e-spec.ts ; puis :
//   TEST_DATABASE_URL=postgresql://... npm run test:db
// Les extensions ajoutees ici (identifiants `sets-db-*`) sont retirees a la fin.
import { PrismaService } from '../src/prisma/prisma.service';
import { SetsService } from '../src/cards/sets.service';

const describeDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;

describeDb('GET /sets against a real PostgreSQL', () => {
  let prisma: PrismaService;
  let sets: SetsService;

  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    prisma = new PrismaService();
    sets = new SetsService(prisma);
    await prisma.$executeRaw`
      INSERT INTO catalog.sets (id, name, total, release_date) VALUES
        ('sets-db-old', 'Sets Old', 10, '1999-01-09'),
        ('sets-db-b', 'Sets Same B', 20, '2020-02-14'),
        ('sets-db-a', 'sets same a', 30, '2020-02-14'),
        ('sets-db-new', 'Sets New', 40, '2024-03-22'),
        ('sets-db-null', 'Sets Unknown', 50, NULL),
        ('sets-db-pct', '100% Sets', 60, NULL)`;
  });

  afterAll(async () => {
    await prisma.$executeRaw`DELETE FROM catalog.sets WHERE id LIKE 'sets-db-%'`;
    await prisma.$disconnect();
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
  });

  const ours = async (filters: Parameters<SetsService['findAll']>[0]) =>
    (await sets.findAll(filters)).items.filter((s) =>
      s.id.startsWith('sets-db-'),
    );

  it('sorts by most recent date, ties by name then id, unknown dates last', async () => {
    const items = await ours({ sort: 'release_date_desc' });

    expect(items.map((s) => s.id)).toEqual([
      'sets-db-new',
      'sets-db-a',
      'sets-db-b',
      'sets-db-old',
      'sets-db-pct',
      'sets-db-null',
    ]);
    expect(items.map((s) => s.releaseDate)).toEqual([
      '2024-03-22',
      '2020-02-14',
      '2020-02-14',
      '1999-01-09',
      null,
      null,
    ]);
  });

  it('sorts by name without regard to case', async () => {
    const items = await ours({ sort: 'name_asc' });

    expect(items.map((s) => s.id)).toEqual([
      'sets-db-pct',
      'sets-db-new',
      'sets-db-old',
      'sets-db-a',
      'sets-db-b',
      'sets-db-null',
    ]);
  });

  it('filters on a case-insensitive substring of the name', async () => {
    const items = await ours({ sort: 'name_asc', name: 'SAME' });

    expect(items.map((s) => s.id)).toEqual(['sets-db-a', 'sets-db-b']);
  });

  it('treats % in the filter as a plain character', async () => {
    const items = await sets.findAll({ sort: 'name_asc', name: '100%' });

    expect(items.items.map((s) => s.id)).toEqual(['sets-db-pct']);
  });

  it('preserves the supplier total with unknown printed total and date', async () => {
    const { items } = await sets.findAll({
      sort: 'name_asc',
      name: 'Darkness',
    });

    expect(items).toEqual([
      {
        id: 'swsh3',
        name: 'Darkness Ablaze',
        printedTotal: null,
        total: 201,
        releaseDate: null,
        supported: true,
      },
    ]);
  });
});
