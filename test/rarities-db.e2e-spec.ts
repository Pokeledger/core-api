import { randomUUID } from 'node:crypto';
import { createCatalogVerifyRateLimiter } from '../src/collection/catalog-verify-rate-limiter';
import { CardsService } from '../src/cards/cards.service';
import { StubCatalogVerifier } from '../src/collection/catalog-verifier';
import { PrismaService } from '../src/prisma/prisma.service';

const describeDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;

describeDb('Catalog rarities against PostgreSQL', () => {
  let prisma: PrismaService;
  const originalDatabaseUrl = process.env.DATABASE_URL;
  const prefix = randomUUID();
  const userId = randomUUID();
  const official = { name: prefix, status: 'active' as const, ownerId: null };

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    prisma = new PrismaService();
    await prisma.card.createMany({
      data: [
        { ...official, id: `${prefix}-rare`, rarity: 'Rare' },
        { ...official, id: `${prefix}-duplicate`, rarity: 'RARE' },
        { ...official, id: `${prefix}-holo`, rarity: 'Rare Holo' },
        { ...official, id: `${prefix}-vmax`, rarity: 'Rare Holo VMAX' },
        { ...official, id: `${prefix}-blank`, rarity: '' },
        { ...official, id: `${prefix}-null`, rarity: null },
        {
          ...official,
          id: `${prefix}-local`,
          rarity: `${prefix}-local`,
          ownerId: userId,
        },
        {
          ...official,
          id: `${prefix}-retired`,
          rarity: `${prefix}-retired`,
          status: 'retired',
        },
        { ...official, id: `${prefix}-unknown`, rarity: `${prefix}%` },
      ],
    });
  });

  afterAll(async () => {
    try {
      await prisma?.card.deleteMany({ where: { id: { startsWith: prefix } } });
    } finally {
      await prisma?.$disconnect();
      if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = originalDatabaseUrl;
    }
  });

  it('lists filterable official rarities and matches Rare exactly, irrespective of case', async () => {
    const service = new CardsService(
      prisma,
      new StubCatalogVerifier(),
      createCatalogVerifyRateLimiter({}, {}),
    );
    const { items } = await service.listRarities();
    expect(
      items
        .filter(
          ({ name }) =>
            name.toLowerCase().startsWith('rare holo') ||
            name.toLowerCase() === 'rare',
        )
        .map(({ name }) => name.toLowerCase()),
    ).toEqual(expect.arrayContaining(['rare holo vmax', 'rare holo', 'rare']));
    const rare = items.filter(({ name }) => name.toLowerCase() === 'rare');
    expect(rare).toHaveLength(1);
    expect(items.filter(({ name }) => name.startsWith(prefix))).toEqual([
      { name: `${prefix}%`, rank: 24 },
    ]);
    const filtered = await service.findAll(userId, {
      name: prefix,
      rarity: rare[0].name,
    });
    expect(filtered.items.map(({ id }) => id)).toEqual([
      `${prefix}-duplicate`,
      `${prefix}-rare`,
    ]);
    const wildcard = await service.findAll(userId, {
      name: prefix,
      rarity: `${prefix}%`,
    });
    expect(wildcard.items.map(({ id }) => id)).toEqual([`${prefix}-unknown`]);
  });
});
