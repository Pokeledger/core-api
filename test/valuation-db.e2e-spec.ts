// Test contre un VRAI PostgreSQL : GET /collection/valuation sur un jeu de reference
// documente. Ignore tant que TEST_DATABASE_URL n'est pas defini.
//
// Preparation : TOUTES les migrations de catalog-sync (dont `20261118130000_card_prices`,
// qui cree `catalog.card_prices`, et `20261203120000_card_price_read_date`), puis `test/db/catalog-seed.sql`, puis
// `test/db/card-prices-seed.sql`, puis les migrations de ce depot ; puis :
//   TEST_DATABASE_URL=postgresql://... npm run test:db
//
// JEU DE REFERENCE (voir les deux fichiers de seed) :
//   swsh3-136 normal x3 a 0.24, swsh3-136 holo x1 a 5.50, swsh3-201 holo x2 a 120.35
//   (le prix 99.00 de sa finition normal ne sert pas), old-1 normal x1 a 0.10 (carte retiree),
//   sv1-1 normal x1 sans prix, sv1-190 normal x1 a 0.00 (prix connu de zero),
//   une carte personnelle normal x2 sans prix.
// Attendu : 3x0.24 + 5.50 + 2x120.35 + 0.10 + 0.00 = 247.02 ; 7 lignes dont 2 inconnues.
import { createCatalogVerifyRateLimiter } from '../src/collection/catalog-verify-rate-limiter';
import { randomUUID } from 'node:crypto';
import { StubCatalogVerifier } from '../src/collection/catalog-verifier';
import { ItemsService } from '../src/collection/items.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { ValuationService } from '../src/valuation/valuation.service';

const describeDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;

describeDb('Collection valuation against a real PostgreSQL', () => {
  let prisma: PrismaService;
  let valuation: ValuationService;
  let items: ItemsService;
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(() => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    prisma = new PrismaService();
    valuation = new ValuationService(prisma);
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

  async function withReferenceCollection(run: (user: string) => Promise<void>) {
    const user = randomUUID();
    await prisma.item.createMany({
      data: [
        { userId: user, cardId: 'swsh3-136', finish: 'normal', quantity: 3 },
        { userId: user, cardId: 'swsh3-136', finish: 'holo', quantity: 1 },
        { userId: user, cardId: 'swsh3-201', finish: 'holo', quantity: 2 },
        { userId: user, cardId: 'old-1', finish: 'normal', quantity: 1 },
        { userId: user, cardId: 'sv1-1', finish: 'normal', quantity: 1 },
        { userId: user, cardId: 'sv1-190', finish: 'normal', quantity: 1 },
      ],
    });
    await items.addLocal(user, {
      name: `Carte ${user}`,
      number: '7',
      setId: 'swsh3',
      finish: 'normal',
      quantity: 2,
      scanned: false,
    });
    try {
      await run(user);
    } finally {
      await prisma.item.deleteMany({ where: { userId: user } });
      await prisma.card.deleteMany({ where: { ownerId: user } });
    }
  }

  it('values the reference collection exactly, per finish', async () => {
    await withReferenceCollection(async (user) => {
      const now = new Date('2026-11-18T15:00:00.000Z');
      const result = await valuation.estimate(user, now);

      expect(result.currency).toBe('USD');
      expect(result.estimatedAt).toBe('2026-11-18T15:00:00.000Z');
      expect(result.total).toBe('247.02');
      expect(result.items).toHaveLength(7);

      const byKey = new Map(
        result.items.map((item) => [`${item.cardId}/${item.finish}`, item]),
      );
      expect(byKey.get('swsh3-136/normal')).toMatchObject({
        name: 'Eevee',
        setName: 'Darkness Ablaze',
        number: '136',
        quantity: 3,
        price: {
          amount: '0.24',
          source: 'TCGplayer',
          referencedAt: '2026-11-08T10:20:36.190Z',
          referencedAtIsReadDate: false,
        },
      });
      expect(byKey.get('swsh3-136/holo')?.price?.amount).toBe('5.50');
      expect(byKey.get('swsh3-201/holo')?.price?.amount).toBe('120.35');
      expect(byKey.get('old-1/normal')?.price?.referencedAt).toBe(
        '2026-10-01T00:00:00.000Z',
      );
      expect(byKey.get('sv1-190/normal')?.price?.amount).toBe('0.00');
      expect(byKey.get('sv1-190/normal')?.price?.referencedAtIsReadDate).toBe(
        true,
      );
      expect(byKey.get('sv1-1/normal')).toMatchObject({
        missingReason: 'unknown',
      });
      expect(byKey.get('sv1-1/normal')).not.toHaveProperty('price');

      const personal = result.items.find((item) =>
        item.cardId.startsWith('local-'),
      );
      expect(personal).toMatchObject({ quantity: 2, missingReason: 'unknown' });
      expect(new Set(result.items.map((item) => item.id)).size).toBe(7);
    });
  });

  it('is read-only and gives the same answer twice', async () => {
    await withReferenceCollection(async (user) => {
      const before = await prisma.item.findMany({ where: { userId: user } });
      const now = new Date('2026-11-18T15:00:00.000Z');
      const first = await valuation.estimate(user, now);
      const second = await valuation.estimate(user, now);
      expect(second).toEqual(first);
      expect(await prisma.item.findMany({ where: { userId: user } })).toEqual(
        before,
      );
    });
  });

  it('keeps users apart and answers an empty collection with no total', async () => {
    await withReferenceCollection(async () => {
      const stranger = await valuation.estimate(randomUUID());
      expect(stranger).toMatchObject({
        currency: 'USD',
        total: null,
        items: [],
      });
    });
  });

  it('treats a price dated after the estimation as unknown', async () => {
    await withReferenceCollection(async (user) => {
      const early = new Date('2026-11-08T10:20:36.189Z');
      const result = await valuation.estimate(user, early);
      expect(result.items.find((i) => i.cardId === 'swsh3-136')).toMatchObject({
        missingReason: 'unknown',
      });
      expect(result.total).toBe('0.10');
    });
  });
});
