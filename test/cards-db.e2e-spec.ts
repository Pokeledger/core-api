// Test contre un VRAI PostgreSQL : recherche de cartes du catalogue (finition, numero,
// tri, ordre naturel, pagination). Ignore tant que TEST_DATABASE_URL n'est pas defini.
//
// Meme preparation que inventory-db.e2e-spec.ts (migration 0_init_catalog de catalog-sync,
// puis test/db/catalog-seed.sql, puis les migrations de ce depot) ; puis :
//   TEST_DATABASE_URL=postgresql://... npm run test:db
// Les cartes et extensions ajoutees ici (identifiants `cdb*`) sont retirees a la fin.
import { createCatalogVerifyRateLimiter } from '../src/collection/catalog-verify-rate-limiter';
import { CardsService } from '../src/cards/cards.service';
import {
  CatalogVerifier,
  type VerificationResult,
} from '../src/collection/catalog-verifier';
import { PrismaService } from '../src/prisma/prisma.service';

const describeDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const USER = '00000000-0000-4000-8000-0000000000cd';

describeDb('GET /catalog/cards against a real PostgreSQL', () => {
  let prisma: PrismaService;
  let cards: CardsService;
  // Faux vérificateur : `found` insère la carte, comme le fait catalog-sync.
  const verifyCardByCriteria = jest.fn((): Promise<VerificationResult> =>
    Promise.resolve({ status: 'absent' }),
  );
  const verifier: CatalogVerifier = {
    verifyCard: () => Promise.resolve({ status: 'absent' }),
    verifyCardByCriteria,
  };

  const originalDatabaseUrl = process.env.DATABASE_URL;

  const insert = (
    id: string,
    setId: string | null,
    number: string,
    name: string,
    flags: [boolean | null, boolean | null, boolean | null],
    secret: boolean | null = false,
    ownerId: string | null = null,
  ) =>
    prisma.$executeRaw`
      INSERT INTO catalog.cards (id, provider_id, owner_id, "setId", name, collection_number, pokedex_numbers, rarity, supertype, types, is_secret, has_normal, has_holo, has_reverse, status)
      VALUES (${id}, ${ownerId === null ? id : null}, ${ownerId}::uuid, ${setId}, ${name}, ${number}, ARRAY[]::int[], 'Common', 'Pokémon', ARRAY[]::text[], ${secret}, ${flags[0]}, ${flags[1]}, ${flags[2]}, 'active')`;

  const idsOf = async (filters: Parameters<CardsService['findAll']>[1]) =>
    (await cards.findAll(USER, filters)).items.map((card) => card.id);

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    prisma = new PrismaService();
    cards = new CardsService(
      prisma,
      verifier,
      createCatalogVerifyRateLimiter({}, {}),
    );
    await prisma.$executeRaw`
      INSERT INTO catalog.sets (id, name, series, total) VALUES
        ('cdb1', 'Cdb One', 'Test', 12), ('cdb2', 'Cdb Two', 'Test', 3)`;
    // Ids ecrits dans l'ordre texte inverse de l'ordre voulu : 10 avant 2 en texte.
    await insert('cdb1-10', 'cdb1', '10', 'Zubat', [true, true, false]);
    await insert('cdb1-2', 'cdb1', '2', 'abra', [true, false, true]);
    await insert('cdb1-1', 'cdb1', '1', 'Magikarp', [null, null, null]);
    await insert(
      'cdb1-TG02',
      'cdb1',
      'TG02',
      'Eevee',
      [false, true, true],
      true,
    );
    await insert('cdb1-4a', 'cdb1', '4A', 'Eevee', [true, true, true]);
    await insert('cdb2-1', 'cdb2', '1', 'Drowzee', [false, false, false]);
    await insert('cdb2-2', 'cdb2', '2', 'Drowzee', [true, null, false]);
    await insert(
      'cdb2-mine',
      null,
      '1',
      'Zzz Mine',
      [true, true, true],
      null,
      USER,
    );
  });

  afterAll(async () => {
    await prisma.$executeRaw`DELETE FROM catalog.cards WHERE id LIKE 'cdb%'`;
    await prisma.$executeRaw`DELETE FROM catalog.sets WHERE id LIKE 'cdb%'`;
    await prisma.$disconnect();
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
  });

  it('orders by set then by numeric collection number: 2 before 10', async () => {
    expect(await idsOf({ setId: 'cdb1', pageSize: 100 })).toEqual([
      'cdb1-1',
      'cdb1-2',
      'cdb1-4a',
      'cdb1-10',
      'cdb1-TG02',
    ]);
  });

  it('ranks a partial name plus printed number above a closer fuzzy match', async () => {
    await insert('cdb-scan-number', null, '025/165', 'AbcScam', [
      true,
      false,
      false,
    ]);
    await insert(
      'cdb-scan-both',
      null,
      '25/165',
      'Rare AbcScan Collector Edition',
      [true, false, false],
    );
    const result = await cards.match(
      USER,
      { name: 'AbcScan', collectorNumber: '025/165' },
      { page: 1, pageSize: 100 },
    );
    expect(
      result.items
        .map(({ id }) => id)
        .filter((id) => id.startsWith('cdb-scan-')),
    ).toEqual(['cdb-scan-both', 'cdb-scan-number']);
  });

  it('ranks an explicit fraction without favoring the supplier set total', async () => {
    await prisma.$executeRaw`
      INSERT INTO catalog.sets (id, name, series, total)
      VALUES ('cdb-denominator-set', 'Scan Set', 'Test', 12)`;
    await insert('cdb-denominator-a-fallback', null, '025', 'ScanDenominator', [
      true,
      false,
      false,
    ]);
    await insert(
      'cdb-denominator-b-set-total',
      'cdb-denominator-set',
      '25',
      'ScanDenominator',
      [true, false, false],
    );
    await insert(
      'cdb-denominator-c-fraction',
      null,
      '025/012',
      'ScanDenominator',
      [true, false, false],
    );

    const result = await cards.match(
      USER,
      { name: 'ScanDenominator', collectorNumber: '025/12' },
      { page: 1, pageSize: 100 },
    );

    expect(
      result.items
        .map(({ id }) => id)
        .filter((id) => id.startsWith('cdb-denominator-')),
    ).toEqual([
      'cdb-denominator-c-fraction',
      'cdb-denominator-a-fallback',
      'cdb-denominator-b-set-total',
    ]);
  });

  it('finds the cards offered in a finish: an unknown availability (null) stays offered', async () => {
    const find = (finish: 'normal' | 'holo' | 'reverse') =>
      idsOf({ setId: 'cdb1', finish, pageSize: 100 });

    expect(await find('normal')).toEqual([
      'cdb1-1',
      'cdb1-2',
      'cdb1-4a',
      'cdb1-10',
    ]);
    expect(await find('holo')).toEqual([
      'cdb1-1',
      'cdb1-4a',
      'cdb1-10',
      'cdb1-TG02',
    ]);
    expect(await find('reverse')).toEqual([
      'cdb1-1',
      'cdb1-2',
      'cdb1-4a',
      'cdb1-TG02',
    ]);
  });

  it('agrees with availableFinishes on every card it returns', async () => {
    const page = await cards.findAll(USER, {
      setId: 'cdb2',
      finish: 'holo',
      pageSize: 100,
    });
    expect(page.items.map((card) => card.id)).toEqual(['cdb2-2']);
    for (const card of page.items) {
      expect(card.availableFinishes).toContain('holo');
    }
  });

  it('finds a printed number without case, and combines it with the other filters', async () => {
    expect(await idsOf({ number: '4a', pageSize: 100 })).toEqual(['cdb1-4a']);
    expect(await idsOf({ number: '2', setId: 'cdb2' })).toEqual(['cdb2-2']);
    const normalOnes = await idsOf({
      number: '1',
      finish: 'normal',
      pageSize: 100,
    });
    expect(normalOnes).toEqual(expect.arrayContaining(['cdb1-1', 'cdb2-mine']));
    expect(normalOnes).not.toContain('cdb2-1'); // has_normal = false
    expect(await idsOf({ number: '1', secret: true })).toEqual([]);
    expect(await idsOf({ number: 'tg02', secret: true })).toEqual([
      'cdb1-TG02',
    ]);
  });

  it('matches padded and unpadded printed numbers before pagination', async () => {
    await insert('cdb-padded-1', null, '001', 'Padded', [true, false, false]);
    const regular = await idsOf({ number: '1', pageSize: 100 });
    expect(regular).toContain('cdb-padded-1');
    expect(regular).toContain('cdb1-1');
    expect(await idsOf({ number: '001', pageSize: 100 })).toEqual(regular);
    await prisma.card.delete({ where: { id: 'cdb-padded-1' } });
  });

  it('sorts by name without case, then by ID, with sort=name_asc', async () => {
    expect(
      await idsOf({ setId: 'cdb1', sort: 'name_asc', pageSize: 100 }),
    ).toEqual(['cdb1-2', 'cdb1-4a', 'cdb1-TG02', 'cdb1-1', 'cdb1-10']);
  });

  it('shows the personal cards of the user, after the cards of a set', async () => {
    expect(await idsOf({ number: '1', pageSize: 100 })).toEqual(
      expect.arrayContaining(['cdb1-1', 'cdb2-1', 'cdb2-mine']),
    );
    const found = await idsOf({ number: '1', pageSize: 100 });
    expect(found.indexOf('cdb2-mine')).toBeGreaterThan(found.indexOf('cdb2-1'));
    expect(await idsOf({ setId: 'personal', pageSize: 100 })).toContain(
      'cdb2-mine',
    );
  });

  it('paginates stably: the pages follow each other without overlap or gap', async () => {
    const all = await idsOf({ pageSize: 100 });
    const pages: string[][] = [];
    for (let page = 1; page <= 4; page += 1) {
      pages.push(await idsOf({ page, pageSize: 3 }));
    }
    const firstPage = await cards.findAll(USER, { page: 1, pageSize: 3 });

    expect(pages.flat()).toEqual(all.slice(0, 12));
    expect(new Set(pages.flat()).size).toBe(pages.flat().length);
    expect(firstPage.total).toBeGreaterThanOrEqual(all.length);
    expect(
      (await cards.findAll(USER, { page: 9999, pageSize: 3 })).items,
    ).toEqual([]);
  });

  it('returns isSecret as true, false or null in the catalog view', async () => {
    const page = await cards.findAll(USER, { number: '1', pageSize: 100 });
    const secretOf = (id: string) =>
      page.items.find((card) => card.id === id)?.isSecret;

    expect(secretOf('cdb2-1')).toBe(false);
    expect(secretOf('cdb2-mine')).toBeNull();
    expect(
      (await cards.findAll(USER, { number: 'TG02' })).items[0].isSecret,
    ).toBe(true);
    expect((await cards.findById(USER, 'cdb1-1')).isSecret).toBe(false);
  });

  it('verifies an unknown precise search, then finds the card saved by catalog-sync', async () => {
    const precise = { setId: 'cdb1', name: 'Cdbverified', number: '77' };
    expect(await idsOf(precise)).toEqual([]);
    expect(verifyCardByCriteria).toHaveBeenLastCalledWith(precise);

    verifyCardByCriteria.mockImplementationOnce(async () => {
      await insert('cdb1-77', 'cdb1', '77', 'Cdbverified', [true, true, true]);
      return { status: 'found' };
    });
    const page = await cards.findAll(USER, precise);

    expect(page.items.map(({ id }) => id)).toEqual(['cdb1-77']);
    expect(page.total).toBe(1);
    // Maintenant en base : plus aucune vérification.
    verifyCardByCriteria.mockClear();
    expect(await idsOf(precise)).toEqual(['cdb1-77']);
    expect(verifyCardByCriteria).not.toHaveBeenCalled();
  });
});
