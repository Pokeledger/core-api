// Test contre un VRAI PostgreSQL (le vrai client Prisma, les vraies requetes).
// Ignore tant que TEST_DATABASE_URL n'est pas defini.
//
// Preparer une base jetable, dans cet ordre :
//   1. catalog-sync : prisma/migrations/0_init_catalog/migration.sql
//   2. test/db/catalog-seed.sql
//   3. prisma/migrations/*/migration.sql de ce depot
// puis : TEST_DATABASE_URL=postgresql://... npm run test:db
// Chaque test utilise ses propres utilisateurs : aucune remise a zero necessaire.
import { createCatalogVerifyRateLimiter } from '../src/collection/catalog-verify-rate-limiter';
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
import { ShelvesService } from '../src/collection/shelves.service';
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
  let shelves: ShelvesService;

  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(() => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    prisma = new PrismaService();
    items = new ItemsService(
      prisma,
      new StubCatalogVerifier(),
      createCatalogVerifyRateLimiter({}, {}),
    );
    binders = new BindersService(prisma);
    cards = new CardsService(
      prisma,
      new StubCatalogVerifier(),
      createCatalogVerifyRateLimiter({}, {}),
    );
    shelves = new ShelvesService(prisma);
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

  it('answers 409 to every loser of a real race between two connections, and keeps one entry per card (RM-BND-04)', async () => {
    // Un 2e client Prisma ouvre ses propres connexions : les demandes partent vraiment en
    // parallele, contrairement a deux appels du meme client dans la meme boucle d'evenements.
    const other = new PrismaService();
    const otherBinders = new BindersService(other);
    try {
      for (let round = 0; round < 10; round += 1) {
        const user = randomUUID();
        const normal = await add(user, 'swsh3-136', 'normal');
        const holo = await add(user, 'swsh3-136', 'holo');
        const reverse = await add(user, 'swsh3-136', 'reverse');
        const binder = await binders.create(user, {
          name: 'Race',
          complete: false,
        });

        const results = await Promise.allSettled([
          binders.linkItem(user, binder.id, Number(normal.id)),
          otherBinders.linkItem(user, binder.id, Number(holo.id)),
          binders.linkItem(user, binder.id, Number(reverse.id)),
          otherBinders.linkItem(user, binder.id, Number(holo.id)),
        ]);

        const entries = await binders.listItems(user, binder.id);
        expect(entries).toHaveLength(1);
        for (const result of results) {
          if (result.status === 'fulfilled') {
            // Une gagnante, ou la meme possession demandee deux fois : meme entree.
            expect(result.value.itemId).toBe(entries[0].itemId);
          } else {
            expect(result.reason).toBeInstanceOf(ConflictException);
            expect(
              (result.reason as ConflictException).getResponse(),
            ).toMatchObject({ code: 'CARD_ALREADY_IN_BINDER' });
          }
        }
        expect(
          results.filter(({ status }) => status === 'fulfilled').length,
        ).toBeGreaterThanOrEqual(1);
      }
    } finally {
      await other.$disconnect();
    }
  });

  it('answers the color in every read of a binder', async () => {
    const user = randomUUID();
    const created = await binders.create(user, {
      name: 'Couleur',
      complete: false,
      color: '#00AA11',
    });

    expect(created.color).toBe('#00AA11');
    expect((await binders.list(user)).map((b) => b.color)).toEqual(['#00AA11']);
    expect((await binders.listSummaries(user, {})).items[0].color).toBe(
      '#00AA11',
    );
    expect((await binders.readDetail(user, created.id, 'custom')).color).toBe(
      '#00AA11',
    );
    expect(
      (await binders.update(user, created.id, { color: null })).color,
    ).toBe(null);
    expect((await binders.readDetail(user, created.id, 'number')).color).toBe(
      null,
    );
  });

  it('lists every binder for the card picker and only the possessions of the requested card (P2A26E1-188)', async () => {
    const user = randomUUID();
    const other = randomUUID();
    const eeveeNormal = await add(user, 'swsh3-136', 'normal');
    const eeveeHolo = await add(user, 'swsh3-136', 'holo');
    const eeveeVmax = await add(user, 'swsh3-201', 'holo');
    const bulbasaur = await add(user, 'sv1-1', 'normal');
    const otherEevee = await add(other, 'swsh3-136', 'normal');

    const a = await binders.create(user, { name: 'A', complete: false });
    const b = await binders.create(user, { name: 'B', complete: false });
    const c = await binders.create(user, { name: 'C', complete: false });
    const d = await binders.create(user, { name: 'D', complete: false });
    const foreign = await binders.create(other, {
      name: 'Autre',
      complete: false,
    });
    await binders.linkItem(user, a.id, Number(eeveeHolo.id));
    await binders.linkItem(user, a.id, Number(bulbasaur.id));
    // B : une autre version d'Eevee (VMAX), pas la carte demandée.
    await binders.linkItem(user, b.id, Number(eeveeVmax.id));
    await binders.linkItem(user, d.id, Number(eeveeNormal.id));
    await binders.linkItem(other, foreign.id, Number(otherEevee.id));

    const summaries = await binders.listSummaries(user, {
      cardId: 'swsh3-136',
    });
    expect(summaries.items).toEqual([
      expect.objectContaining({
        id: String(a.id),
        cardCount: 2,
        possessionIds: [eeveeHolo.id],
      }),
      expect.objectContaining({
        id: String(b.id),
        cardCount: 1,
        possessionIds: [],
      }),
      expect.objectContaining({
        id: String(c.id),
        cardCount: 0,
        possessionIds: [],
      }),
      expect.objectContaining({
        id: String(d.id),
        cardCount: 1,
        possessionIds: [eeveeNormal.id],
      }),
    ]);

    // Sans cardId : mêmes classeurs, possessionIds vide.
    expect(
      (await binders.listSummaries(user, {})).items.map((s) => [
        s.id,
        s.possessionIds,
      ]),
    ).toEqual([a, b, c, d].map(({ id }) => [String(id), []]));
    // Le filtre de nom s'applique toujours, sans exclure selon la carte.
    expect(
      (
        await binders.listSummaries(user, { cardId: 'swsh3-136', name: 'c' })
      ).items.map((s) => s.id),
    ).toEqual([String(c.id)]);
    // L'autre compte ne voit que son classeur, avec sa possession à lui.
    expect(
      (await binders.listSummaries(other, { cardId: 'swsh3-136' })).items,
    ).toEqual([
      expect.objectContaining({
        id: String(foreign.id),
        possessionIds: [otherEevee.id],
      }),
    ]);
  });

  it('increments binder metadata revision once on changes and keeps it on no-ops', async () => {
    const user = randomUUID();
    const binder = await binders.create(user, {
      name: 'Colors',
      complete: false,
    });
    try {
      const changed = await binders.update(user, binder.id, {
        color: '#123ABC',
      });
      expect(changed).toMatchObject({
        color: '#123ABC',
        revision: binder.revision + 1,
      });
      const same = await binders.update(user, binder.id, { color: '#123ABC' });
      expect(same.revision).toBe(changed.revision);
      const removed = await binders.update(user, binder.id, { color: null });
      expect(removed).toMatchObject({
        color: null,
        revision: changed.revision + 1,
      });
      const multiple = await binders.update(user, binder.id, {
        name: 'Renamed',
        complete: true,
        color: '#000000',
      });
      expect(multiple.revision).toBe(removed.revision + 1);
    } finally {
      await binders.remove(user, binder.id);
    }
  });

  it('stores binder color and accepts only one concurrent finish per card and binder', async () => {
    const user = randomUUID();
    const normal = await add(user, 'swsh3-136', 'normal');
    const holo = await add(user, 'swsh3-136', 'holo');
    const first = await binders.create(user, {
      name: 'First',
      complete: false,
      color: '#123ABC',
    });
    const second = await binders.create(user, {
      name: 'Second',
      complete: false,
    });

    const results = await Promise.allSettled([
      binders.linkItem(user, first.id, Number(normal.id)),
      binders.linkItem(user, first.id, Number(holo.id)),
    ]);
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(
      1,
    );
    expect(results.find(({ status }) => status === 'rejected')).toMatchObject({
      reason: expect.any(ConflictException),
    });
    const [linked] = await binders.listItems(user, first.id);
    expect(await binders.listItems(user, first.id)).toHaveLength(1);
    await binders.linkItem(user, second.id, linked.itemId);
    expect(await binders.listItems(user, second.id)).toHaveLength(1);
    expect(await binders.findById(user, first.id)).toMatchObject({
      color: '#123ABC',
    });
    expect((await items.list(user, filters)).items).toHaveLength(2);
  });

  it('keeps one cover per account and card through concurrent choices, merge and removal', async () => {
    const user = randomUUID();
    const other = randomUUID();
    const normal = await add(user, 'swsh3-136', 'normal');
    const holo = await add(user, 'swsh3-136', 'holo');
    const unrelated = await add(user, 'sv1-1', 'normal');
    const foreign = await add(other, 'swsh3-136', 'normal');

    await items.setCover(other, Number(foreign.id));
    await items.setCover(user, Number(unrelated.id));
    await Promise.all([
      items.setCover(user, Number(normal.id)),
      items.setCover(user, Number(holo.id)),
    ]);
    const list = (owner: string) =>
      items.list(owner, { ...filters, cardId: 'swsh3-136' });
    expect((await list(user)).items.filter((item) => item.cover)).toHaveLength(
      1,
    );
    expect((await list(other)).items[0].cover).toBe(true);

    await items.setCover(user, Number(normal.id));
    await expect(
      items.update(user, Number(normal.id), { finish: 'holo' }),
    ).resolves.toMatchObject({
      id: holo.id,
      cover: true,
    });
    const remaining = await add(user, 'swsh3-136', 'normal');
    await items.remove(user, Number(holo.id));
    expect((await list(user)).items).toMatchObject([
      { id: remaining.id, cover: false },
    ]);
    expect(
      (await items.list(user, { ...filters, cardId: 'sv1-1' })).items[0].cover,
    ).toBe(true);
  });

  it('stores photos privately, excludes them from lists and preserves them on merge', async () => {
    const user = randomUUID();
    const other = randomUUID();
    const source = await add(user, 'swsh3-136', 'normal');
    const target = await add(user, 'swsh3-136', 'holo');
    const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]);
    try {
      delete process.env.CORE_PUBLIC_URL;
      const stored = await items.updatePhoto(user, Number(source.id), image);
      expect(stored.photoUrl).toMatch(
        new RegExp(`^collection/items/${source.id}/photo\\?v=\\d+$`),
      );
      expect((await items.list(user, filters)).items[0].photoUrl).toBe(
        stored.photoUrl,
      );
      await new Promise((resolve) => setTimeout(resolve, 5));
      const replaced = await items.updatePhoto(user, Number(source.id), image);
      expect(replaced.photoUrl).not.toBe(stored.photoUrl);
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
      expect(await items.removePhoto(user, Number(target.id))).toMatchObject({
        photoUrl: null,
      });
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

  // P2A26E1-208 : le total de l'extension (secrètes comprises) ne sert plus au classement du scan.
  // Seule une fraction explicite égale à celle lue passe en premier ; le reste est départagé par
  // identifiant. `matchingSet` est dans une extension dont le total vaut 198, comme la fraction
  // lue, et ne passe pas avant les autres (voir aussi cards-db.e2e-spec.ts).
  it('ranks an explicit matching fraction first and ignores the set total', async () => {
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
        ids.wrongFraction,
        ids.wrongSet,
        ids.matchingSet,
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

  it('keeps one saved order when two clients use the same revision', async () => {
    const user = randomUUID();
    const binder = await binders.create(user, {
      name: 'Two clients',
      complete: false,
    });
    const a = await add(user, 'swsh3-136', 'holo');
    const b = await add(user, 'sv1-1', 'normal');
    const first = await binders.linkItem(user, binder.id, Number(a.id));
    const second = await binders.linkItem(user, binder.id, Number(b.id));
    const before = await binders.readDetail(user, binder.id, 'custom');

    await expect(
      binders.saveOrder(user, binder.id, {
        entryIds: [second.id],
        expectedRevision: before.revision,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(await binders.readDetail(user, binder.id, 'custom')).toEqual(before);

    const attempts = await Promise.allSettled([
      binders.saveOrder(user, binder.id, {
        entryIds: [second.id, first.id],
        expectedRevision: before.revision,
      }),
      binders.saveOrder(user, binder.id, {
        entryIds: [first.id, second.id],
        expectedRevision: before.revision,
      }),
    ]);
    const saved = attempts.find((attempt) => attempt.status === 'fulfilled');
    const denied = attempts.find((attempt) => attempt.status === 'rejected');
    expect(denied?.reason).toBeInstanceOf(ConflictException);
    expect(saved?.value.revision).toBe(before.revision + 1);
    expect(saved?.value.entries.map(({ position }) => position)).toEqual([
      1, 2,
    ]);
    expect(await binders.readDetail(user, binder.id, 'custom')).toEqual(
      saved?.value,
    );

    await prisma.item.delete({ where: { id: Number(a.id) } });
    const afterDelete = await binders.readDetail(user, binder.id, 'custom');
    expect(afterDelete.revision).toBe(before.revision + 2);
    expect(afterDelete.entries.map(({ id }) => id)).toEqual([
      String(second.id),
    ]);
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
  // docs/api/inventory.md : les vues que lit l'application Android sans agréger toutes les pages.
  describe('shelves and summary (GET /collection/sets, GET /collection/summary)', () => {
    const everything = { page: 1, pageSize: 10, sort: 'name' } as const;
    const cleanUp = async (...users: string[]) => {
      await prisma.item.deleteMany({ where: { userId: { in: users } } });
      await prisma.card.deleteMany({ where: { ownerId: { in: users } } });
    };

    it('summarises the whole collection, doubles by card AND finish, and only for the account', async () => {
      const user = randomUUID();
      const other = randomUUID();
      try {
        await add(user, 'swsh3-136', 'holo', 3);
        await add(user, 'swsh3-136', 'reverse', 2);
        await add(user, 'sv1-1', 'normal', 1);
        await add(user, 'sv1-1', 'holo', 1);
        await add(other, 'sv1-1', 'normal', 9);

        await expect(shelves.summary(user, {})).resolves.toEqual({
          copies: 7,
          distinctCards: 2,
          duplicates: 3,
        });
        await expect(
          shelves.summary(user, { minQuantity: 2 }),
        ).resolves.toEqual({ copies: 5, distinctCards: 1, duplicates: 3 });
        await expect(
          shelves.summary(user, { setId: 'sv1', finish: 'normal' }),
        ).resolves.toEqual({ copies: 1, distinctCards: 1, duplicates: 0 });
        await expect(shelves.summary(randomUUID(), {})).resolves.toEqual({
          copies: 0,
          distinctCards: 0,
          duplicates: 0,
        });
      } finally {
        await cleanUp(user, other);
      }
    });

    it('adds up to the same totals as walking every page of the list', async () => {
      const user = randomUUID();
      try {
        await add(user, 'swsh3-136', 'holo', 3);
        await add(user, 'swsh3-201', 'holo', 2);
        await add(user, 'sv1-1', 'normal', 4);
        await add(user, 'sv1-190', 'normal', 1);

        const walked = [];
        for (let page = 1; ; page += 1) {
          const result = await items.list(user, {
            ...filters,
            page,
            pageSize: 2,
          });
          walked.push(...result.items);
          if (walked.length >= result.total) break;
        }
        const summary = await shelves.summary(user, {});

        expect(summary.copies).toBe(
          walked.reduce((sum, item) => sum + item.quantity, 0),
        );
        expect(summary.duplicates).toBe(
          walked.reduce((sum, item) => sum + item.duplicates, 0),
        );
        expect(summary.distinctCards).toBe(
          new Set(walked.map((item) => item.card.id)).size,
        );
      } finally {
        await cleanUp(user);
      }
    });

    it('makes one shelf per extension, personal cards last, paginated by extension', async () => {
      const user = randomUUID();
      try {
        await add(user, 'sv1-1', 'normal', 1);
        await add(user, 'swsh3-136', 'holo', 2);
        await add(user, 'swsh3-136', 'normal', 1);
        await add(user, 'swsh3-201', 'holo', 1);
        await items.addLocal(user, {
          name: 'Ma carte maison',
          number: 'A1',
          setId: 'swsh3',
          finish: 'normal',
          quantity: 1,
          scanned: false,
        });

        const page = await shelves.listSets(user, everything);

        expect(page.total).toBe(3);
        expect(
          page.items.map((shelf) => [shelf.setName, shelf.cardCount]),
        ).toEqual([
          ['Darkness Ablaze', 2],
          ['Scarlet & Violet', 1],
          [undefined, 1],
        ]);
        expect(page.items[2]).not.toHaveProperty('setId');
        // Un rayon porte les possessions de ses cartes, les finitions d'une carte ensemble.
        expect(
          page.items[0].items.map((item) => [
            item.card.id,
            item.finish,
            item.duplicates,
          ]),
        ).toEqual([
          ['swsh3-136', 'normal', 0],
          ['swsh3-136', 'holo', 1],
          ['swsh3-201', 'holo', 0],
        ]);

        const second = await shelves.listSets(user, {
          page: 2,
          pageSize: 1,
          sort: 'name',
        });
        expect(second.total).toBe(3);
        expect(second.items.map((shelf) => shelf.setName)).toEqual([
          'Scarlet & Violet',
        ]);
        const beyond = await shelves.listSets(user, {
          page: 9,
          pageSize: 1,
          sort: 'name',
        });
        expect(beyond).toEqual({ items: [], page: 9, pageSize: 1, total: 3 });
      } finally {
        await cleanUp(user);
      }
    });

    it('orders the extensions by number of cards owned with sort=cards and cards_asc', async () => {
      const user = randomUUID();
      try {
        await add(user, 'swsh3-136', 'normal');
        await add(user, 'swsh3-201', 'holo');
        await add(user, 'sv1-1', 'normal');

        const most = await shelves.listSets(user, {
          ...everything,
          sort: 'cards',
        });
        const fewest = await shelves.listSets(user, {
          ...everything,
          sort: 'cards_asc',
        });

        expect(most.items.map((shelf) => shelf.setId)).toEqual([
          'swsh3',
          'sv1',
        ]);
        expect(fewest.items.map((shelf) => shelf.setId)).toEqual([
          'sv1',
          'swsh3',
        ]);
      } finally {
        await cleanUp(user);
      }
    });

    it('applies the filters to the cards of each shelf and hides an extension without a match', async () => {
      const user = randomUUID();
      try {
        await add(user, 'swsh3-136', 'holo', 2);
        await add(user, 'sv1-1', 'normal', 1);

        const doubles = await shelves.listSets(user, {
          ...everything,
          minQuantity: 2,
        });
        const named = await shelves.listSets(user, {
          ...everything,
          name: 'bulba',
        });

        expect(doubles.items.map((shelf) => shelf.setId)).toEqual(['swsh3']);
        expect(doubles.total).toBe(1);
        expect(named.items.map((shelf) => shelf.setId)).toEqual(['sv1']);
      } finally {
        await cleanUp(user);
      }
    });

    it('shows the same possessions as the list of that extension ("Voir tout"), in the same order', async () => {
      const user = randomUUID();
      try {
        await add(user, 'swsh3-201', 'holo');
        await add(user, 'swsh3-136', 'reverse', 2);
        await add(user, 'swsh3-136', 'normal');

        const [shelf] = (await shelves.listSets(user, everything)).items;
        const list = await items.list(user, {
          ...filters,
          setId: 'swsh3',
          sort: 'set',
        });

        expect(shelf.items.map((item) => item.id)).toEqual(
          list.items.map((item) => item.id),
        );
      } finally {
        await cleanUp(user);
      }
    });

    it('never shows the possessions of another account', async () => {
      const user = randomUUID();
      const other = randomUUID();
      try {
        await add(other, 'sv1-1', 'normal', 5);

        await expect(shelves.listSets(user, everything)).resolves.toMatchObject(
          {
            items: [],
            total: 0,
          },
        );
        expect((await shelves.listSets(other, everything)).total).toBe(1);
      } finally {
        await cleanUp(user, other);
      }
    });
  });

  it('keeps both concurrent additions but applies only one of two renames or removals from the same revision (P2A26E1-187, P2A26E1-216)', async () => {
    // Deux clients (deux clients Prisma, donc de vraies connexions paralleles) lisent la
    // meme revision puis ecrivent. Ajouts (P2A26E1-216) : les deux passent, positions
    // distinctes, revision +2. Renommage et retrait : une seule gagne, l'autre recoit
    // REVISION_CONFLICT.
    const other = new PrismaService();
    const otherBinders = new BindersService(other);
    const conflict = { response: { code: 'REVISION_CONFLICT' } };
    try {
      for (let round = 0; round < 5; round += 1) {
        const user = randomUUID();
        const first = await add(user, 'swsh3-136', 'normal');
        const second = await add(user, 'swsh3-201', 'normal');
        const binder = await binders.create(user, {
          name: 'Course',
          complete: false,
        });

        const links = await Promise.allSettled([
          binders.linkItem(user, binder.id, Number(first.id), {
            expectedRevision: binder.revision,
          }),
          otherBinders.linkItem(user, binder.id, Number(second.id), {
            expectedRevision: binder.revision,
          }),
        ]);
        expect(links.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
        const afterLink = await binders.readDetail(user, binder.id, 'custom');
        expect(afterLink.entries).toHaveLength(2);
        expect(
          afterLink.entries.map(({ possession }) => possession.id).sort(),
        ).toEqual([first.id, second.id].sort());
        expect(
          new Set(afterLink.entries.map(({ position }) => position)).size,
        ).toBe(2);
        expect(afterLink.revision).toBe(binder.revision + 2);

        const renames = await Promise.allSettled([
          binders.update(user, binder.id, {
            name: 'Client 1',
            expectedRevision: afterLink.revision,
          }),
          otherBinders.update(user, binder.id, {
            name: 'Client 2',
            expectedRevision: afterLink.revision,
          }),
        ]);
        expect(renames.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        expect(renames.find((r) => r.status === 'rejected')).toMatchObject({
          reason: conflict,
        });
        const afterRename = await binders.readDetail(user, binder.id, 'custom');
        expect(afterRename.revision).toBe(afterLink.revision + 1);

        const entryItemId = Number(afterRename.entries[0].possession.id);
        const removals = await Promise.allSettled([
          binders.unlinkItem(user, binder.id, entryItemId, {
            expectedRevision: afterRename.revision,
          }),
          otherBinders.unlinkItem(user, binder.id, entryItemId, {
            expectedRevision: afterRename.revision,
          }),
        ]);
        expect(removals.filter((r) => r.status === 'fulfilled')).toHaveLength(
          1,
        );
        expect(removals.find((r) => r.status === 'rejected')).toMatchObject({
          reason: conflict,
        });
        const afterRemoval = await binders.readDetail(
          user,
          binder.id,
          'custom',
        );
        expect(afterRemoval.entries).toHaveLength(1);
        expect(afterRemoval.revision).toBe(afterRename.revision + 1);
      }
    } finally {
      await other.$disconnect();
    }
  });

  it('leaves the binder untouched on a stale revision, a duplicate or a foreign binder (P2A26E1-187)', async () => {
    const user = randomUUID();
    const stranger = randomUUID();
    const normal = await add(user, 'swsh3-136', 'normal');
    const holo = await add(user, 'swsh3-136', 'holo');
    const binder = await binders.create(user, {
      name: 'Intact',
      complete: false,
    });
    const linked = await binders.linkItem(user, binder.id, Number(normal.id), {
      expectedRevision: binder.revision,
    });
    const before = await binders.readDetail(user, binder.id, 'custom');

    await expect(
      binders.update(user, binder.id, {
        name: 'Perime',
        expectedRevision: binder.revision,
      }),
    ).rejects.toMatchObject({ response: { code: 'REVISION_CONFLICT' } });
    await expect(
      binders.unlinkItem(user, binder.id, Number(normal.id), {
        expectedRevision: binder.revision,
      }),
    ).rejects.toMatchObject({ response: { code: 'REVISION_CONFLICT' } });
    // Doublon : meme possession (aucun effet) puis autre finition (409), revision inchangee.
    await expect(
      binders.linkItem(user, binder.id, Number(normal.id), {
        expectedRevision: before.revision,
      }),
    ).resolves.toMatchObject({ id: linked.id });
    await expect(
      binders.linkItem(user, binder.id, Number(holo.id), {
        expectedRevision: before.revision,
      }),
    ).rejects.toMatchObject({ response: { code: 'CARD_ALREADY_IN_BINDER' } });
    // Un autre compte : 404, meme avec la bonne revision.
    await expect(
      binders.update(stranger, binder.id, {
        name: 'Pirate',
        expectedRevision: before.revision,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      binders.unlinkItem(stranger, binder.id, Number(normal.id), {
        expectedRevision: before.revision,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(await binders.readDetail(user, binder.id, 'custom')).toEqual(before);

    // Chemins historiques : sans revision, rien n'est compare.
    await expect(
      binders.update(user, binder.id, { name: 'Sans revision' }),
    ).resolves.toMatchObject({ name: 'Sans revision' });
    await expect(
      binders.unlinkItem(user, binder.id, Number(normal.id)),
    ).resolves.toEqual({ deleted: true });
  });

  describe('concurrent additions to one binder (P2A26E1-216)', () => {
    // Cartes de test reutilisables d'une execution a l'autre (ON CONFLICT).
    const BURST = 10;
    const burstCards = Array.from(
      { length: BURST },
      (_, index) => `qa-216-${index + 1}`,
    );

    // Une extension a part : les specs qui comptent les cartes de swsh3 ou sv1 ne bougent pas.
    beforeAll(async () => {
      await prisma.$executeRaw`INSERT INTO catalog.sets (id, name, total)
        VALUES ('qa-216', 'QA P2A26E1-216', ${BURST}) ON CONFLICT DO NOTHING`;
      for (const [index, id] of burstCards.entries())
        await prisma.$executeRaw`INSERT INTO catalog.cards
            (id, provider_id, "setId", name, collection_number, has_normal, has_holo, has_reverse, status)
          VALUES (${id}, ${id}, 'qa-216', ${`QA 216 ${index + 1}`}, ${String(index + 1)}, true, true, true, 'active')
          ON CONFLICT DO NOTHING`;
    });

    it('keeps every addition of a burst from a stale revision: distinct positions, revision +1 each', async () => {
      const other = new PrismaService();
      const otherBinders = new BindersService(other);
      try {
        const user = randomUUID();
        const possessions = [];
        for (const cardId of burstCards)
          possessions.push(await add(user, cardId, 'normal'));
        const binder = await binders.create(user, {
          name: 'Rafale',
          complete: false,
        });

        // Chaque client part de la revision de creation, perimee des le 1er ajout.
        const results = await Promise.allSettled(
          possessions.map((possession, index) =>
            (index % 2 ? otherBinders : binders).linkItem(
              user,
              binder.id,
              Number(possession.id),
              { expectedRevision: binder.revision, v2: true },
            ),
          ),
        );

        expect(results.filter((r) => r.status === 'rejected')).toEqual([]);
        const detail = await binders.readDetail(user, binder.id, 'custom');
        expect(detail.entries).toHaveLength(BURST);
        // Positions affichees a partir de 1 : 1..10, sans trou ni doublon.
        expect(detail.entries.map(({ position }) => position)).toEqual(
          Array.from({ length: BURST }, (_, index) => index + 1),
        );
        expect(detail.revision).toBe(binder.revision + BURST);
      } finally {
        await other.$disconnect();
      }
    });

    it('keeps one entry when the same possession is added twice at once, revision +1', async () => {
      const other = new PrismaService();
      const otherBinders = new BindersService(other);
      try {
        const user = randomUUID();
        const possession = await add(user, 'sv1-1', 'normal');
        const binder = await binders.create(user, {
          name: 'Double',
          complete: false,
        });

        const [first, second] = await Promise.all([
          binders.linkItem(user, binder.id, Number(possession.id), {
            expectedRevision: binder.revision,
          }),
          otherBinders.linkItem(user, binder.id, Number(possession.id), {
            expectedRevision: binder.revision,
          }),
        ]);

        // Meme reponse pour les deux : le lien unique.
        expect(first).toMatchObject({ id: (second as { id: number }).id });
        const detail = await binders.readDetail(user, binder.id, 'custom');
        expect(detail.entries).toHaveLength(1);
        expect(detail.revision).toBe(binder.revision + 1);
      } finally {
        await other.$disconnect();
      }
    });

    it('answers 404 to another account, without adding anything', async () => {
      const user = randomUUID();
      const stranger = randomUUID();
      const possession = await add(stranger, 'sv1-1', 'normal');
      const binder = await binders.create(user, {
        name: 'Prive',
        complete: false,
      });

      await expect(
        binders.linkItem(stranger, binder.id, Number(possession.id)),
      ).rejects.toBeInstanceOf(NotFoundException);
      const detail = await binders.readDetail(user, binder.id, 'custom');
      expect(detail.entries).toHaveLength(0);
      expect(detail.revision).toBe(binder.revision);
    });
  });
});
