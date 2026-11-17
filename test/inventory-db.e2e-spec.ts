// Test contre un VRAI PostgreSQL (le vrai client Prisma, les vraies requetes).
// Ignore tant que TEST_DATABASE_URL n'est pas defini.
//
// Preparer une base jetable, dans cet ordre :
//   0. CREATE SCHEMA catalog; CREATE SCHEMA collection; CREATE SCHEMA history;
//   1. catalog-sync : prisma/migrations/0_init_catalog/migration.sql
//   2. test/db/catalog-seed.sql
//   3. prisma/migrations/*/migration.sql de ce depot
// puis : TEST_DATABASE_URL=postgresql://... npm run test:db
// Chaque test utilise ses propres utilisateurs : aucune remise a zero necessaire.
import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { BindersService } from '../src/binders/binders.service';
import { CardsService } from '../src/cards/cards.service';
import { StubCatalogVerifier } from '../src/collection/catalog-verifier';
import type { ItemFilters } from '../src/collection/item-input.pipes';
import { ItemsService } from '../src/collection/items.service';
import { HistoryService } from '../src/history/history.service';
import { PrismaService } from '../src/prisma/prisma.service';

const describeDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const filters: ItemFilters = {
  sort: 'set',
  page: 1,
  pageSize: 20,
};

describeDb('Inventory against a real PostgreSQL', () => {
  let prisma: PrismaService;
  let items: ItemsService;
  let binders: BindersService;
  let cards: CardsService;
  let history: HistoryService;

  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(() => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    prisma = new PrismaService();
    items = new ItemsService(prisma, new StubCatalogVerifier());
    binders = new BindersService(prisma);
    cards = new CardsService(prisma);
    history = new HistoryService(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
  });

  const add = (
    user: string,
    cardId: string,
    finish: 'normal' | 'holo' | 'reverse',
    quantity = 1,
  ) =>
    items
      .add(user, { cardId, finish, quantity, scanned: false })
      .then((result) => result.item);

  it('stores photos privately, excludes them from lists and preserves them on merge', async () => {
    const user = randomUUID();
    const other = randomUUID();
    const source = await add(user, 'swsh3-136', 'normal');
    const target = await add(user, 'swsh3-136', 'holo');
    const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]);
    try {
      await items.updatePhoto(user, Number(source.id), image);
      await expect(
        items.getPhoto(other, Number(source.id)),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect((await items.getPhoto(user, Number(source.id))).bytes).toEqual(
        image,
      );
      expect((await items.list(user, filters)).items[0]).not.toHaveProperty(
        'imageScanned',
      );
      await items.update(user, Number(source.id), { finish: 'holo' });
      expect((await items.getPhoto(user, Number(target.id))).bytes).toEqual(
        image,
      );
      await items.removePhoto(user, Number(target.id));
      await expect(
        items.getPhoto(user, Number(target.id)),
      ).rejects.toBeInstanceOf(NotFoundException);
    } finally {
      await prisma.item.deleteMany({ where: { userId: user } });
    }
  });

  it('ranks scan candidates by collection number before Pokédex, and paginates', async () => {
    const user = randomUUID();
    const criteria = {
      name: 'Eevee',
      pokedexNumber: 133,
      collectorNumber: '0201/201',
    };
    const first = await cards.match(user, criteria, { page: 1, pageSize: 1 });
    const second = await cards.match(user, criteria, { page: 2, pageSize: 1 });
    expect(
      await cards.findAll(user, { ...criteria, page: 1, pageSize: 1 }),
    ).toEqual(first);
    expect(
      await cards.findAll(user, { ...criteria, page: 2, pageSize: 1 }),
    ).toEqual(second);
    expect(first.total).toBe(2);
    expect(first.items.map((card) => card.id)).toEqual(['swsh3-201']);
    expect(second.items.map((card) => card.id)).toEqual(['swsh3-136']);
    expect(
      await cards.match(user, criteria, { page: 3, pageSize: 1 }),
    ).toMatchObject({ items: [], total: 2 });
    expect(
      (
        await cards.match(
          user,
          { pokedexNumber: 133 },
          { page: 1, pageSize: 10 },
        )
      ).items.map((card) => card.id),
    ).toEqual(['swsh3-136', 'swsh3-201']);
    expect(
      (
        await cards.match(
          user,
          {
            name: 'Bulbasaur',
            pokedexNumber: 999,
          },
          { page: 1, pageSize: 10 },
        )
      ).items.map((card) => card.id),
    ).toEqual(['sv1-1']);
    const numberFirst = await cards.match(
      user,
      { name: 'Bulbasaur', pokedexNumber: 133, collectorNumber: '1/198' },
      { page: 1, pageSize: 10 },
    );
    expect(numberFirst.items.map((card) => card.id)).toEqual([
      'sv1-1',
      'swsh3-136',
      'swsh3-201',
    ]);
  });

  it('ranks similar names among number matches before other criteria across pages', async () => {
    const owner = randomUUID();
    const other = randomUUID();
    const prefix = randomUUID();
    const number = BigInt(`0x${prefix.replace(/-/g, '')}`).toString();
    const ids = [
      'exact',
      'similar',
      'different',
      'name',
      'private',
      'retired',
    ].map((suffix) => `${prefix}-${suffix}`);
    await prisma.card.createMany({
      data: [
        {
          id: ids[0],
          ownerId: owner,
          name: 'Pikachu',
          collectionNumber: number,
        },
        {
          id: ids[1],
          ownerId: owner,
          name: 'Pikachv',
          collectionNumber: number,
        },
        {
          id: ids[2],
          ownerId: owner,
          name: 'Other',
          collectionNumber: `${number}/165`,
          pokedexNumbers: [25],
        },
        {
          id: ids[3],
          ownerId: owner,
          name: 'Pikachu',
          collectionNumber: '42',
          pokedexNumbers: [25],
        },
        {
          id: ids[4],
          ownerId: other,
          name: 'Pikachu',
          collectionNumber: number,
        },
        {
          id: ids[5],
          ownerId: owner,
          name: 'Pikachu',
          collectionNumber: number,
          status: 'retired',
        },
      ],
    });
    try {
      const input = {
        name: 'pikachu',
        collectorNumber: `${number}/165`,
        pokedexNumber: 25,
      };
      const pages = await Promise.all(
        [1, 2, 3, 4].map((page) =>
          cards.match(owner, input, { page, pageSize: 1 }),
        ),
      );
      expect(pages.map((page) => page.items[0].id)).toEqual(ids.slice(0, 4));
      expect(pages.map((page) => page.total)).toEqual([4, 4, 4, 4]);
    } finally {
      await prisma.card.deleteMany({ where: { id: { in: ids } } });
    }
  });

  it('finds number matches despite a different name and ranks them before name-only matches', async () => {
    const owner = randomUUID();
    const prefix = randomUUID();
    const name = `Scan ${prefix}`;
    const fullId = `${prefix}-full`;
    const numberId = `${prefix}-number`;
    const nameId = `${prefix}-name`;
    await prisma.card.createMany({
      data: [
        {
          id: fullId,
          ownerId: owner,
          name: 'Other',
          collectionNumber: '099991987/0165',
        },
        {
          id: numberId,
          ownerId: owner,
          name: 'Other',
          collectionNumber: '99991987',
        },
        { id: nameId, ownerId: owner, name, collectionNumber: '42' },
      ],
    });
    try {
      const input = { name, collectorNumber: '99991987/165' };
      const first = await cards.match(owner, input, { page: 1, pageSize: 1 });
      const second = await cards.match(owner, input, { page: 2, pageSize: 1 });
      const third = await cards.match(owner, input, { page: 3, pageSize: 1 });
      expect(first.total).toBe(3);
      expect([
        first.items[0].id,
        second.items[0].id,
        third.items[0].id,
      ]).toEqual([fullId, numberId, nameId]);
    } finally {
      await prisma.card.deleteMany({
        where: { id: { in: [fullId, numberId, nameId] } },
      });
    }
  });

  it('fetches only exact normalized number candidates visible to the user', async () => {
    const owner = randomUUID();
    const other = randomUUID();
    const prefix = randomUUID();
    const number = BigInt(`0x${prefix.replace(/-/g, '')}`).toString();
    const ids = [
      'plain',
      'padded',
      'fraction',
      'partial',
      'invalid',
      'other',
      'retired',
    ].map((suffix) => `${prefix}-${suffix}`);
    await prisma.card.createMany({
      data: [
        { id: ids[0], ownerId: owner, name: 'Other', collectionNumber: number },
        {
          id: ids[1],
          ownerId: owner,
          name: 'Other',
          collectionNumber: `000${number}`,
        },
        {
          id: ids[2],
          ownerId: owner,
          name: 'Other',
          collectionNumber: `00${number}/00165`,
        },
        {
          id: ids[3],
          ownerId: owner,
          name: 'Other',
          collectionNumber: `${number}1`,
        },
        {
          id: ids[4],
          ownerId: owner,
          name: 'Other',
          collectionNumber: `${number}/165x`,
        },
        { id: ids[5], ownerId: other, name: 'Other', collectionNumber: number },
        {
          id: ids[6],
          ownerId: owner,
          name: 'Other',
          collectionNumber: number,
          status: 'retired',
        },
      ],
    });
    const findMany = jest.spyOn(prisma.card, 'findMany');
    try {
      const page = await cards.match(
        owner,
        { name: `No match ${prefix}`, collectorNumber: `${number}/165` },
        { page: 1, pageSize: 10 },
      );
      expect(page.items.map(({ id }) => id)).toEqual([ids[2], ids[1], ids[0]]);
      const fetched = await findMany.mock.results[0].value;
      expect(fetched.map(({ id }: { id: string }) => id).sort()).toEqual(
        [ids[0], ids[1], ids[2]].sort(),
      );
    } finally {
      findMany.mockRestore();
      await prisma.card.deleteMany({ where: { id: { in: ids } } });
    }
  });

  it('counts and ranks a large match set before fetching only the requested page', async () => {
    const owner = randomUUID();
    const prefix = randomUUID();
    const name = `Scan ${prefix}`;
    const ids = Array.from(
      { length: 125 },
      (_, i) => `${prefix}-${String(i).padStart(3, '0')}`,
    );
    await prisma.card.createMany({
      data: ids.map((id, i) => ({
        id,
        ownerId: owner,
        name,
        collectionNumber: i === 124 ? '000/00' : '0',
      })),
    });
    const findMany = jest.spyOn(prisma.card, 'findMany');
    try {
      const input = { name, collectorNumber: '00/000' };
      const first = await cards.match(owner, input, { page: 1, pageSize: 10 });
      const last = await cards.match(owner, input, { page: 13, pageSize: 10 });
      const empty = await cards.match(owner, input, { page: 14, pageSize: 10 });
      expect(first.total).toBe(125);
      expect(first.items.map(({ id }) => id)).toEqual([
        ids[124],
        ...ids.slice(0, 9),
      ]);
      expect(last.items.map(({ id }) => id)).toEqual(ids.slice(119, 124));
      expect(empty).toMatchObject({ items: [], total: 125 });
      expect(findMany).toHaveBeenCalledTimes(2);
      for (const [args] of findMany.mock.calls) {
        const idFilter = args?.where?.id as { in: string[] } | undefined;
        expect(idFilter?.in.length).toBeLessThanOrEqual(10);
      }
    } finally {
      findMany.mockRestore();
      await prisma.card.deleteMany({ where: { id: { in: ids } } });
    }
  });

  it('uses the set total to rank matching numbers, below an explicit matching fraction', async () => {
    const user = randomUUID();
    const suffix = randomUUID();
    const number = BigInt(`0x${suffix.replace(/-/g, '')}`).toString();
    const name = `Scan ${suffix}`;
    const ids = {
      wrongFraction: `a-${suffix}`,
      wrongSet: `b-${suffix}`,
      matchingSet: `y-${suffix}`,
      full: `z-${suffix}`,
    };
    await prisma.card.createMany({
      data: [
        {
          id: ids.wrongFraction,
          name,
          setId: 'sv1',
          collectionNumber: `${number}/200`,
        },
        { id: ids.wrongSet, name, setId: 'swsh3', collectionNumber: number },
        { id: ids.matchingSet, name, setId: 'sv1', collectionNumber: number },
        { id: ids.full, name, collectionNumber: `${number}/198` },
      ],
    });
    try {
      const input = { collectorNumber: `${number}/198` };
      const first = await cards.match(user, input, { page: 1, pageSize: 2 });
      const second = await cards.match(user, input, { page: 2, pageSize: 2 });
      expect(first.total).toBe(4);
      expect([...first.items, ...second.items].map((card) => card.id)).toEqual([
        ids.full,
        ids.matchingSet,
        ids.wrongFraction,
        ids.wrongSet,
      ]);
    } finally {
      await prisma.card.deleteMany({
        where: { id: { in: Object.values(ids) } },
      });
    }
  });

  it('only matches active cards visible to the session and treats name literally', async () => {
    const owner = randomUUID();
    const other = randomUUID();
    const prefix = randomUUID();
    const ownId = `${prefix}-own`;
    const otherId = `${prefix}-other`;
    const retiredId = `${prefix}-retired`;
    const name = `Scan ${prefix}`;
    await prisma.card.createMany({
      data: [
        { id: ownId, ownerId: owner, name },
        { id: otherId, ownerId: other, name },
        { id: retiredId, ownerId: owner, name, status: 'retired' },
      ],
    });
    try {
      const page = await cards.match(
        owner,
        { name },
        { page: 1, pageSize: 10 },
      );
      expect(page.items.map((card) => card.id)).toEqual([ownId]);
      expect(page.total).toBe(1);
      expect(
        (
          await cards.match(
            owner,
            { name: `${name}%` },
            { page: 1, pageSize: 10 },
          )
        ).items,
      ).toEqual([]);
    } finally {
      await prisma.card.deleteMany({
        where: { id: { in: [ownId, otherId, retiredId] } },
      });
    }
  });

  it('accumulates additions in one row and counts doubles per finish (S1, S3)', async () => {
    const user = randomUUID();

    await add(user, 'swsh3-136', 'holo', 2);
    const holo = await add(user, 'swsh3-136', 'holo', 3);
    const normal = await add(user, 'swsh3-136', 'normal', 1);

    expect(holo).toMatchObject({ quantity: 5, duplicates: 4 });
    expect(normal).toMatchObject({ quantity: 1, duplicates: 0 });
    expect((await items.list(user, filters)).total).toBe(2);
  });

  it('loses no addition under concurrency (RM-ACC-13)', async () => {
    const user = randomUUID();

    await Promise.all(
      Array.from({ length: 10 }, () => add(user, 'sv1-1', 'normal')),
    );

    expect((await items.list(user, filters)).items[0].quantity).toBe(10);
  });

  it('reports exactly one creation when the same first add runs five times together', async () => {
    const user = randomUUID();

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        items.add(user, {
          cardId: 'sv1-1',
          finish: 'normal',
          quantity: 1,
          scanned: false,
        }),
      ),
    );

    expect(results.filter((result) => result.created)).toHaveLength(1);
    expect(Math.max(...results.map((r) => r.item.quantity))).toBe(5);
  });

  it('applies the catalog rules: unknown card, retired card, missing finish', async () => {
    const user = randomUUID();

    await expect(add(user, 'nope-1', 'normal')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(add(user, 'old-1', 'normal')).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(add(user, 'swsh3-201', 'reverse')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(add(user, 'swsh3-201', 'holo')).resolves.toMatchObject({
      quantity: 1,
    });
    expect((await items.list(user, filters)).total).toBe(1);
  });

  it('filters, sorts and paginates with a stable order', async () => {
    const user = randomUUID();
    await add(user, 'swsh3-136', 'holo', 2);
    await add(user, 'swsh3-201', 'holo', 1);
    await add(user, 'sv1-1', 'normal', 1);
    await add(user, 'sv1-190', 'normal', 4);
    await add(user, 'sv1-170', 'reverse', 1);

    const names = async (extra: Partial<ItemFilters>) =>
      (await items.list(user, { ...filters, ...extra })).items.map(
        (i) => i.card.id,
      );

    expect(await names({ nationalPokedexNumber: 133 })).toEqual([
      'swsh3-136',
      'swsh3-201',
    ]);
    expect(await names({ number: '136' })).toEqual(['swsh3-136']);
    expect(await names({ secret: true })).toEqual(['swsh3-201']);
    expect(await names({ supertype: 'energy' })).toEqual(['sv1-190']);
    expect(await names({ setId: 'sv1', doublesOnly: true })).toEqual([
      'sv1-190',
    ]);
    expect(await names({ setId: 'sv1' })).toEqual([
      'sv1-1',
      'sv1-170',
      'sv1-190',
    ]);

    const pages = [1, 2, 3].map((page) => names({ page, pageSize: 2 }));
    const all = (await Promise.all(pages)).flat();
    expect(new Set(all).size).toBe(5);
  });

  it('isolates accounts and refuses a local card of another account (S9, RM-SEC-02)', async () => {
    const owner = randomUUID();
    const other = randomUUID();
    const mine = await add(owner, 'sv1-1', 'normal', 2);

    expect((await items.list(other, filters)).total).toBe(0);
    await expect(items.remove(other, Number(mine.id))).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      items.update(other, Number(mine.id), { quantity: 9 }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect((await items.list(owner, filters)).items[0].quantity).toBe(2);

    const local = await items.addLocal(owner, {
      name: `Carte ${owner}`,
      number: '7',
      setId: 'swsh3',
      finish: 'normal',
      quantity: 1,
      scanned: false,
    });

    await expect(add(other, local.card.id, 'normal')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('only exposes official and own local cards through the catalog', async () => {
    const owner = randomUUID();
    const other = randomUUID();
    const local = await items.addLocal(owner, {
      name: `Carte ${owner}`,
      number: '7',
      setId: 'swsh3',
      finish: 'normal',
      quantity: 1,
      scanned: false,
    });

    expect(await cards.findById(owner, 'swsh3-136')).toMatchObject({
      id: 'swsh3-136',
      isLocal: false,
    });
    expect(await cards.findById(owner, local.card.id)).toMatchObject({
      id: local.card.id,
      isLocal: true,
      setId: null,
      name: `Carte ${owner}`,
    });
    await expect(cards.findById(other, local.card.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const own = await cards.findAll(owner, { name: `Carte ${owner}` });
    expect(own.items.map((card) => card.id)).toEqual([local.card.id]);
    expect(own.total).toBe(1);
    expect(
      (await cards.findAll(other, { name: `Carte ${owner}` })).items,
    ).toEqual([]);
  });

  it('creates one local card per user, name and number, without a set (RM-CAT-12)', async () => {
    const user = randomUUID();
    const input = {
      name: `Carte ${user}`,
      number: '7',
      setId: 'swsh3',
      finish: 'normal' as const,
      quantity: 1,
      scanned: false,
    };

    const first = await items.addLocal(user, input);
    const second = await items.addLocal(user, { ...input, quantity: 2 });
    const stored = await prisma.card.findUnique({
      where: { id: first.card.id },
    });

    expect(second.id).toBe(first.id);
    expect(second.quantity).toBe(3);
    expect(stored).toMatchObject({
      ownerId: user,
      setId: null,
      providerId: null,
    });
  });

  it('creates a single local card when two identical requests run together', async () => {
    const user = randomUUID();
    const input = {
      name: `Course ${user}`,
      number: '9',
      setId: 'swsh3',
      finish: 'normal' as const,
      quantity: 1,
      scanned: false,
    };

    const results = await Promise.all(
      Array.from({ length: 5 }, () => items.addLocal(user, input)),
    );

    const cards = await prisma.card.count({ where: { ownerId: user } });
    expect(cards).toBe(1);
    expect(new Set(results.map((r) => r.card.id)).size).toBe(1);
    expect((await items.list(user, filters)).items[0].quantity).toBe(5);
  });

  it('replaces the quantity of the source then merges: 5 normal + 2 holo, holo with 3 -> 5 holo', async () => {
    const user = randomUUID();
    const normal = await add(user, 'swsh3-136', 'normal', 5);
    await add(user, 'swsh3-136', 'holo', 2);

    const merged = await items.update(user, Number(normal.id), {
      finish: 'holo',
      quantity: 3,
    });

    expect(merged).toMatchObject({ finish: 'holo', quantity: 5 });
    const list = await items.list(user, filters);
    expect(list.items.map((i) => i.quantity)).toEqual([5]);
  });

  it('answers 409 QUANTITY_OVERFLOW instead of a 500 when a total exceeds a 32 bit integer', async () => {
    const user = randomUUID();
    await add(user, 'swsh3-136', 'holo', 2147483647);

    await expect(add(user, 'swsh3-136', 'holo', 1)).rejects.toBeInstanceOf(
      ConflictException,
    );
    const normal = await add(user, 'swsh3-136', 'normal', 1);
    await expect(
      items.update(user, Number(normal.id), { finish: 'holo' }),
    ).rejects.toBeInstanceOf(ConflictException);
    const stored = (await items.list(user, filters)).items;
    expect(stored.find((i) => i.finish === 'holo')?.quantity).toBe(2147483647);
    expect(stored.find((i) => i.finish === 'normal')?.quantity).toBe(1);
  });

  it('sorts by rarity and by the total of each card, keeping the finishes of a card together', async () => {
    const user = randomUUID();
    await add(user, 'swsh3-136', 'holo', 1);
    await add(user, 'swsh3-136', 'normal', 6);
    await add(user, 'sv1-1', 'normal', 3);
    await add(user, 'sv1-190', 'normal', 2);

    const order = async (sort: ItemFilters['sort']) =>
      (await items.list(user, { ...filters, sort })).items.map(
        (i) => `${i.card.id}:${i.finish}`,
      );

    expect(await order('quantity')).toEqual([
      'swsh3-136:normal',
      'swsh3-136:holo',
      'sv1-1:normal',
      'sv1-190:normal',
    ]);
    expect((await order('quantity_asc'))[0]).toBe('sv1-190:normal');
    const byRarity = await order('rarity');
    expect(byRarity).toHaveLength(4);
    expect(byRarity.slice(0, 2).sort()).toEqual(
      expect.arrayContaining(['swsh3-136:holo', 'swsh3-136:normal']),
    );
  });

  it('merges a finish change into the existing finish without losing quantity (S8)', async () => {
    const user = randomUUID();
    const normal = await add(user, 'swsh3-136', 'normal', 1);
    await add(user, 'swsh3-136', 'holo', 5);

    const merged = await items.update(user, Number(normal.id), {
      finish: 'holo',
    });

    expect(merged).toMatchObject({ finish: 'holo', quantity: 6 });
    expect((await items.list(user, filters)).total).toBe(1);
  });

  it('keeps one quantity whatever the binders, and cleans links on removal (S4, S5)', async () => {
    const user = randomUUID();
    const item = await add(user, 'swsh3-136', 'holo', 6);
    const other = await add(user, 'sv1-1', 'normal', 1);
    const a = await binders.create(user, { name: 'A', complete: false });
    const b = await binders.create(user, { name: 'B', complete: false });

    await binders.linkItem(user, a.id, Number(item.id));
    await binders.linkItem(user, b.id, Number(item.id));
    await binders.linkItem(user, a.id, Number(item.id));
    await binders.linkItem(user, a.id, Number(other.id));

    expect(
      (await binders.listItems(user, a.id)).map((l) => l.position),
    ).toEqual([0, 1]);
    expect(
      (await items.list(user, { ...filters, name: 'eevee' })).items[0].quantity,
    ).toBe(6);

    await binders.remove(user, b.id);
    expect((await items.list(user, { ...filters, name: 'eevee' })).total).toBe(
      1,
    );

    await items.remove(user, Number(item.id));
    expect(
      await prisma.binderCard.count({ where: { itemId: Number(item.id) } }),
    ).toBe(0);
    expect((await items.list(user, filters)).total).toBe(1);
  });

  it('refuses to link into the binder or with the item of another user (RM-BND-03)', async () => {
    const owner = randomUUID();
    const other = randomUUID();
    const item = await add(owner, 'sv1-1', 'normal');
    const binder = await binders.create(other, { name: 'B', complete: false });
    const ownerBinder = await binders.create(owner, {
      name: 'A',
      complete: false,
    });

    await expect(
      binders.linkItem(other, binder.id, Number(item.id)),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      binders.listItems(other, ownerBinder.id),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
  // RM-HIS-01 a 05 : l'historique que lit l'application Android, sur une vraie base.
  describe('history (docs/api/history.md)', () => {
    const everything = { limit: 50, order: 'desc', type: undefined } as const;
    const cleanUp = async (user: string) => {
      await prisma.movementEvent.deleteMany({ where: { userId: user } });
      await prisma.item.deleteMany({ where: { userId: user } });
    };

    it('writes one event per validated mutation and reads them newest first', async () => {
      const user = randomUUID();
      try {
        const holo = await add(user, 'swsh3-136', 'holo', 2);
        await items.update(user, Number(holo.id), { quantity: 5 });
        await items.update(user, Number(holo.id), { finish: 'reverse' });
        await items.remove(user, Number(holo.id));

        const page = await history.list(user, everything);

        expect(page.nextCursor).toBeNull();
        expect(
          page.items.map((event) => [
            event.type,
            'finish' in event ? event.finish : undefined,
            'previousFinish' in event ? event.previousFinish : undefined,
            'quantityDelta' in event ? event.quantityDelta : undefined,
          ]),
        ).toEqual([
          ['removal', 'reverse', undefined, -5],
          ['correction', 'reverse', 'holo', 5],
          ['correction', 'holo', undefined, 3],
          ['acquisition', 'holo', undefined, 2],
        ]);
        expect(page.items[3]).toMatchObject({
          card: { id: 'swsh3-136', name: 'Eevee', setName: 'Darkness Ablaze' },
        });
      } finally {
        await cleanUp(user);
      }
    });

    it('writes no event for a refused mutation, and shows only the account events', async () => {
      const user = randomUUID();
      const other = randomUUID();
      try {
        const item = await add(other, 'sv1-1', 'normal');
        await expect(
          items.update(user, Number(item.id), { quantity: 9 }),
        ).rejects.toBeInstanceOf(NotFoundException);
        await expect(
          items.remove(user, Number(item.id)),
        ).rejects.toBeInstanceOf(NotFoundException);

        expect((await history.list(user, everything)).items).toEqual([]);
        expect((await history.list(other, everything)).items).toHaveLength(1);
      } finally {
        await cleanUp(user);
        await cleanUp(other);
      }
    });

    it('pages by cursor without repeating or skipping an event, even when new ones arrive', async () => {
      const user = randomUUID();
      try {
        const cardIds = [
          'swsh3-136',
          'sv1-1',
          'sv1-190',
          'sv1-170',
          'swsh3-201',
        ];
        for (const cardId of cardIds) await add(user, cardId, 'holo');

        const first = await history.list(user, { ...everything, limit: 2 });
        // Un evenement arrive en tete entre deux lectures : les pages ne se decalent pas.
        await add(user, 'sv1-1', 'normal');
        const second = await history.list(user, {
          ...everything,
          limit: 2,
          cursor: first.nextCursor ?? undefined,
        });
        const third = await history.list(user, {
          ...everything,
          limit: 2,
          cursor: second.nextCursor ?? undefined,
        });

        const ids = [first, second, third].flatMap((page) =>
          page.items.map((event) => event.id),
        );
        expect(ids).toHaveLength(5);
        expect(new Set(ids).size).toBe(5);
        expect(third.nextCursor).toBeNull();
        expect(ids).toEqual([...ids].sort((a, b) => b - a));
      } finally {
        await cleanUp(user);
      }
    });

    it('records every one of 5 simultaneous adds (RM-ACC-13) with the same total', async () => {
      const user = randomUUID();
      try {
        await Promise.all(
          Array.from({ length: 5 }, () => add(user, 'swsh3-136', 'normal')),
        );

        const page = await history.list(user, everything);
        const stored = await prisma.item.findFirst({ where: { userId: user } });

        expect(stored?.quantity).toBe(5);
        expect(page.items).toHaveLength(5);
        expect(
          page.items.reduce(
            (sum, event) =>
              sum +
              ('quantityDelta' in event ? Number(event.quantityDelta) : 0),
            0,
          ),
        ).toBe(5);
      } finally {
        await cleanUp(user);
      }
    });

    it('reads imports and movements as one flow: no shared id, one total order, pages continue across both', async () => {
      const user = randomUUID();
      const summary = {
        copiesAdded: 5,
        cardsCreated: 2,
        cardsUpdated: 1,
        unrecognized: 0,
      };
      const confirmImport = async () => {
        const batch = await prisma.inventoryImport.create({
          data: {
            userId: user,
            expiresAt: new Date(Date.now() + 60_000),
            snapshot: {},
          },
        });
        return prisma.importEvent.create({
          data: { userId: user, importId: batch.id, summary },
        });
      };
      try {
        await add(user, 'swsh3-136', 'holo', 2);
        const firstImport = await confirmImport();
        await add(user, 'sv1-1', 'normal', 1);
        const secondImport = await confirmImport();
        await add(user, 'sv1-190', 'normal', 1);

        const all = await history.list(user, everything);
        const ids = all.items.map((event) => event.id);

        expect(all.items.map((event) => event.type)).toEqual([
          'acquisition',
          'import',
          'acquisition',
          'import',
          'acquisition',
        ]);
        expect(new Set(ids).size).toBe(5);
        expect(ids).toContain(firstImport.id);
        expect(ids).toContain(secondImport.id);
        expect(all.items[1]).toMatchObject({ type: 'import', summary });

        const walked: number[] = [];
        let cursor: string | undefined;
        do {
          const page = await history.list(user, {
            ...everything,
            limit: 2,
            cursor,
          });
          walked.push(...page.items.map((event) => event.id));
          cursor = page.nextCursor ?? undefined;
        } while (cursor);
        expect(walked).toEqual(ids);

        const imports = await history.list(user, {
          ...everything,
          type: 'import',
        });
        expect(imports.items.map((event) => event.id)).toEqual([
          secondImport.id,
          firstImport.id,
        ]);
        const movements = await history.list(user, {
          ...everything,
          type: 'acquisition',
        });
        expect(movements.items).toHaveLength(3);
      } finally {
        await prisma.importEvent.deleteMany({ where: { userId: user } });
        await prisma.inventoryImport.deleteMany({ where: { userId: user } });
        await cleanUp(user);
      }
    });

    it('filters by type and reverses the order', async () => {
      const user = randomUUID();
      try {
        const item = await add(user, 'sv1-1', 'normal', 3);
        await items.remove(user, Number(item.id));

        const removals = await history.list(user, {
          ...everything,
          type: 'removal',
        });
        const oldest = await history.list(user, {
          ...everything,
          order: 'asc',
        });

        expect(removals.items.map((event) => event.type)).toEqual(['removal']);
        expect(oldest.items.map((event) => event.type)).toEqual([
          'acquisition',
          'removal',
        ]);
      } finally {
        await cleanUp(user);
      }
    });
  });
});
