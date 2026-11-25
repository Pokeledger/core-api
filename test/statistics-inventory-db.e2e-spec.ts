// Test contre un VRAI PostgreSQL : GET /collection/statistics sur un jeu de reference
// documente. Ignore tant que TEST_DATABASE_URL n'est pas defini.
//
// Meme preparation que inventory-db.e2e-spec.ts : migration `0_init_catalog` de
// catalog-sync, puis `test/db/catalog-seed.sql`, puis les migrations de ce depot ; puis :
//   TEST_DATABASE_URL=postgresql://... npm run test:db
//
// JEU DE REFERENCE (catalogue de test, `test/db/catalog-seed.sql`) :
//   swsh3  Darkness Ablaze   swsh3-136 Eevee        Rare         (base)
//                            swsh3-201 Eevee VMAX   Rare Secret  (secrete)
//   sv1    Scarlet & Violet  sv1-1   Bulbasaur     Common       (secret inconnu : base)
//                            sv1-190 Grass Energy   Common       (base)
//                            sv1-170 Professor Oak  Uncommon     (base)
//                            old-1   Old Card       Common       (RETIREE du catalogue)
// Possessions de l'utilisateur :
//   swsh3-136 normal x3, swsh3-136 holo x1, swsh3-201 holo x2, sv1-1 normal x1,
//   old-1 normal x1 + une carte personnelle normal x2.
// Attendu (hors carte personnelle) :
//   exemplaires 3+1+2+1+1 = 8 ; references (carte + finition) 5 ; cartes distinctes 4 ;
//   doubles (quantite - 1, par carte ET finition) 2+0+1+0+0 = 3.
import { createCatalogVerifyRateLimiter } from '../src/collection/catalog-verify-rate-limiter';
import { randomUUID } from 'node:crypto';
import { StubCatalogVerifier } from '../src/collection/catalog-verifier';
import { ItemsService } from '../src/collection/items.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { StatisticsService } from '../src/statistics/statistics.service';

const describeDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;

const progress = (done: number, total: number) => ({
  completed: done,
  total,
  acquired: done,
  target: total,
  missing: total - done,
});

describeDb('Collection statistics against a real PostgreSQL', () => {
  let prisma: PrismaService;
  let statistics: StatisticsService;
  let items: ItemsService;

  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(() => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    prisma = new PrismaService();
    statistics = new StatisticsService(prisma);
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

  async function withReferenceCollection(
    run: (user: string) => Promise<void>,
    options: { personal?: boolean } = {},
  ) {
    const user = randomUUID();
    await prisma.item.createMany({
      data: [
        { userId: user, cardId: 'swsh3-136', finish: 'normal', quantity: 3 },
        { userId: user, cardId: 'swsh3-136', finish: 'holo', quantity: 1 },
        { userId: user, cardId: 'swsh3-201', finish: 'holo', quantity: 2 },
        { userId: user, cardId: 'sv1-1', finish: 'normal', quantity: 1 },
        { userId: user, cardId: 'old-1', finish: 'normal', quantity: 1 },
      ],
    });
    if (options.personal) {
      await items.addLocal(user, {
        name: `Carte ${user}`,
        number: '7',
        setId: 'swsh3',
        finish: 'normal',
        quantity: 2,
        scanned: false,
      });
    }
    try {
      await run(user);
    } finally {
      await prisma.item.deleteMany({ where: { userId: user } });
    }
  }

  it('totals the reference collection: copies, distinct cards, references and duplicates (RM-STA-01, 02)', async () => {
    await withReferenceCollection(async (user) => {
      const stats = await statistics.get(user, {});

      expect(stats).toMatchObject({
        copies: 8,
        references: 5,
        distinctCards: 4,
        duplicates: 3,
      });
    });
  });

  it('splits the copies and the distinct cards by rarity, the unknown rarity last', async () => {
    await withReferenceCollection(async (user) => {
      const { byRarity } = await statistics.get(user, {});

      expect(byRarity).toEqual([
        { rarity: 'Common', copies: 2, distinctCards: 2 },
        { rarity: 'Rare', copies: 4, distinctCards: 1 },
        { rarity: 'Rare Secret', copies: 2, distinctCards: 1 },
      ]);
    });
  });

  it('counts the progress of an extension in distinct cards, secret cards apart, retired cards out (RM-STA-03)', async () => {
    await withReferenceCollection(async (user) => {
      const { sets } = await statistics.get(user, {});

      expect(sets).toEqual([
        {
          setId: 'swsh3',
          setName: 'Darkness Ablaze',
          base: progress(1, 1),
          secret: progress(1, 1),
        },
        {
          setId: 'sv1',
          setName: 'Scarlet & Violet',
          // sv1-1 (secret inconnu), sv1-190 et sv1-170 : 3 cartes ; old-1 est retiree.
          base: progress(1, 3),
          secret: null,
        },
      ]);
    });
  });

  it('leaves the personal cards out of every official extension, and finds them with setId=personal', async () => {
    await withReferenceCollection(
      async (user) => {
        const all = await statistics.get(user, {});
        const personal = await statistics.get(user, { setId: 'personal' });

        expect(all.copies).toBe(10);
        expect(all.sets.map((s) => s.setId)).toEqual(['swsh3', 'sv1']);
        expect(all.sets[0].base).toEqual(progress(1, 1));
        expect(personal).toMatchObject({
          copies: 2,
          distinctCards: 1,
          references: 1,
          duplicates: 1,
          sets: [],
        });
      },
      { personal: true },
    );
  });

  it('applies the filters to the whole collection, alone and together', async () => {
    await withReferenceCollection(async (user) => {
      const holo = await statistics.get(user, { finish: 'holo' });
      const rare = await statistics.get(user, { rarity: 'rare' });
      const sv1 = await statistics.get(user, { setId: 'sv1' });
      const none = await statistics.get(user, {
        setId: 'sv1',
        finish: 'holo',
      });

      expect(holo).toMatchObject({
        copies: 3,
        references: 2,
        distinctCards: 2,
        duplicates: 1,
      });
      expect(rare).toMatchObject({
        copies: 4,
        references: 2,
        distinctCards: 1,
        duplicates: 2,
      });
      // `rarity` ne tient pas compte de la casse ; la secrete de l'extension reste a faire.
      expect(rare.sets).toEqual([
        {
          setId: 'swsh3',
          setName: 'Darkness Ablaze',
          base: progress(1, 1),
          secret: progress(0, 1),
        },
      ]);
      expect(sv1).toMatchObject({ copies: 2, references: 2, distinctCards: 2 });
      expect(sv1.sets.map((s) => s.setId)).toEqual(['sv1']);
      expect(none).toEqual({
        copies: 0,
        distinctCards: 0,
        references: 0,
        duplicates: 0,
        byRarity: [],
        sets: [],
      });
    });
  });

  it('answers zeros for an empty collection and never counts the cards of other accounts (RM-STA-04)', async () => {
    await withReferenceCollection(async () => {
      const stranger = randomUUID();

      expect(await statistics.get(stranger, {})).toEqual({
        copies: 0,
        distinctCards: 0,
        references: 0,
        duplicates: 0,
        byRarity: [],
        sets: [],
      });
    });
  });

  it('reads a fresh state at every call: additions and removals show up (RM-STA, lecture suivante)', async () => {
    await withReferenceCollection(async (user) => {
      await prisma.item.create({
        data: {
          userId: user,
          cardId: 'sv1-190',
          finish: 'reverse',
          quantity: 5,
        },
      });
      const after = await statistics.get(user, {});
      await prisma.item.deleteMany({
        where: { userId: user, cardId: 'sv1-190' },
      });
      const removed = await statistics.get(user, {});

      expect(after.copies).toBe(13);
      expect(after.sets.find((s) => s.setId === 'sv1')?.base).toEqual(
        progress(2, 3),
      );
      expect(removed.copies).toBe(8);
    });
  });
});
