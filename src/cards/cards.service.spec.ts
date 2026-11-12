import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CardsService } from './cards.service';

const USER = 'user-a';
const visibility = [{ ownerId: null }, { ownerId: USER }];
const WITH_SET = { set: { select: { name: true, total: true } } };

const row = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  providerId: id,
  ownerId: null,
  setId: 'base1',
  set: { name: 'Base', total: 102 },
  name: `Card ${id}`,
  collectionNumber: '1',
  pokedexNumbers: [],
  rarity: 'Common',
  supertype: 'Pokémon',
  types: [],
  subtypes: [],
  evolvesFrom: null,
  imageSmall: null,
  imageLarge: null,
  isSecret: null,
  hasNormal: null,
  hasHolo: null,
  hasReverse: null,
  status: 'active',
  updatedAt: new Date('2026-11-04T10:00:00Z'),
  ...overrides,
});

describe('CardsService', () => {
  let service: CardsService;
  const findMany = jest.fn();
  const findUnique = jest.fn();
  const count = jest.fn();
  const queryRaw = jest.fn();
  const transaction = jest.fn((operations: Promise<unknown>[]) =>
    Promise.all(operations),
  );

  beforeEach(async () => {
    findMany.mockReset();
    findUnique.mockReset();
    count.mockReset().mockResolvedValue(0);
    queryRaw.mockReset().mockResolvedValue([]);
    transaction.mockClear();
    const module = await Test.createTestingModule({
      providers: [
        CardsService,
        {
          provide: PrismaService,
          useValue: {
            card: { findMany, findUnique, count },
            $queryRaw: queryRaw,
            $transaction: transaction,
          },
        },
      ],
    }).compile();
    service = module.get(CardsService);
  });

  it('ranks scan candidates before paginating and excludes partial number matches', async () => {
    const candidate = (
      id: string,
      name: string,
      collectionNumber: string | null,
      pokedexNumbers: number[] = [],
      total?: number,
    ) => ({
      id,
      name,
      collectionNumber,
      pokedexNumbers,
      set: total === undefined ? null : { total },
    });
    const candidates = [
      candidate('name', 'Eevee', null),
      candidate('partial', 'Other', '1360'),
      candidate('invalid', 'Other', '136/201x'),
      candidate('number', 'Other', '00136/200'),
      candidate('set', 'Other', '00136', [], 201),
      candidate('fraction', 'Other', '00136/0201'),
      candidate('dex', 'Other', null, [133]),
    ];
    findMany
      .mockResolvedValueOnce(candidates)
      .mockResolvedValueOnce([row('fraction')]);
    queryRaw.mockResolvedValue([
      { id: 'fraction' },
      { id: 'set' },
      { id: 'number' },
    ]);

    await expect(
      service.match(
        USER,
        { name: 'Eevee', pokedexNumber: 133, collectorNumber: '0136/0201' },
        { page: 2, pageSize: 1 },
      ),
    ).resolves.toEqual({
      items: [
        expect.objectContaining({
          id: 'fraction',
          setName: 'Base',
          printedTotal: 102,
        }),
      ],
      page: 2,
      pageSize: 1,
      total: 5,
    });
    expect(findMany.mock.calls[1][0].where.id.in).toEqual(['fraction']);
    expect(findMany.mock.calls[0][0].where.AND[1].OR).toContainEqual({
      id: { in: ['fraction', 'set', 'number'] },
    });
    expect(findMany.mock.calls[1][0].include).toEqual(WITH_SET);
    expect(queryRaw.mock.calls[0].slice(1)).toEqual([
      USER,
      '^0*136(/[0-9]+)?$',
    ]);
  });

  it('matches zero-padded zero and uses bytewise ID order for ties', async () => {
    findMany
      .mockResolvedValueOnce([
        {
          id: 'b',
          name: 'Other',
          collectionNumber: '000/00',
          pokedexNumbers: [],
          set: null,
        },
        {
          id: 'A',
          name: 'Other',
          collectionNumber: '0/0',
          pokedexNumbers: [],
          set: null,
        },
      ])
      .mockResolvedValueOnce([row('b'), row('A')]);
    queryRaw.mockResolvedValue([{ id: 'b' }, { id: 'A' }]);
    await expect(
      service.match(
        USER,
        { name: 'absent', collectorNumber: '00/000' },
        { page: 1, pageSize: 10 },
      ),
    ).resolves.toEqual({
      items: [
        expect.objectContaining({ id: 'A' }),
        expect.objectContaining({ id: 'b' }),
      ],
      page: 1,
      pageSize: 10,
      total: 2,
    });
    expect(queryRaw.mock.calls[0][2]).toBe('^0*0(/[0-9]+)?$');
  });

  it('escapes wildcard characters in scan names and skips empty pages', async () => {
    findMany.mockResolvedValue([]);
    await expect(
      service.match(
        USER,
        { name: String.raw`a%_\b` },
        { page: 1, pageSize: 10 },
      ),
    ).resolves.toEqual({ items: [], page: 1, pageSize: 10, total: 0 });
    expect(findMany.mock.calls[0][0].where.AND[1].OR).toEqual([
      { name: { contains: String.raw`a\%\_\\b`, mode: 'insensitive' } },
    ]);
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  const listCall = (where: unknown, extra: Record<string, unknown> = {}) => ({
    where,
    include: WITH_SET,
    orderBy: { id: 'asc' },
    skip: 0,
    take: 20,
    ...extra,
  });

  it('returns a page in the Android shape, ordered by ID, 20 per page by default', async () => {
    count.mockResolvedValue(45);
    findMany.mockResolvedValue([row('base1-1'), row('base1-10')]);

    const page = await service.findAll(USER);

    expect(page).toMatchObject({ page: 1, pageSize: 20, total: 45 });
    expect(page.items.map(({ id }) => id)).toEqual(['base1-1', 'base1-10']);
    expect(page.items[0]).toMatchObject({
      setName: 'Base',
      printedTotal: 102,
      number: '1',
      isLocal: false,
      availableFinishes: ['normal', 'holo', 'reverse'],
    });
    expect(findMany).toHaveBeenCalledWith(listCall({ OR: visibility }));
    expect(count).toHaveBeenCalledWith({ where: { OR: visibility } });
  });

  it('returns an empty page when there are no cards', async () => {
    findMany.mockResolvedValue([]);
    await expect(service.findAll(USER)).resolves.toEqual({
      items: [],
      page: 1,
      pageSize: 20,
      total: 0,
    });
  });

  it('skips the previous pages', async () => {
    findMany.mockResolvedValue([]);
    await service.findAll(USER, { page: 3, pageSize: 10 });
    expect(findMany).toHaveBeenCalledWith(
      listCall({ OR: visibility }, { skip: 20, take: 10 }),
    );
  });

  it.each(['setId', 'rarity', 'supertype'])(
    'filters by %s without case sensitivity',
    async (filter) => {
      findMany.mockResolvedValue([row('card-1')]);

      await service.findAll(USER, { [filter]: 'Example' });
      expect(findMany).toHaveBeenCalledWith(
        listCall({
          AND: [
            { OR: visibility },
            { [filter]: { equals: 'Example', mode: 'insensitive' } },
          ],
        }),
      );
    },
  );

  it('searches the name by content, like the inventory', async () => {
    findMany.mockResolvedValue([]);

    await service.findAll(USER, { name: 'pika' });
    expect(findMany).toHaveBeenCalledWith(
      listCall({
        AND: [
          { OR: visibility },
          { name: { contains: 'pika', mode: 'insensitive' } },
        ],
      }),
    );
  });

  it('filters by collection number, national Pokédex number and secret', async () => {
    findMany.mockResolvedValue([]);

    await service.findAll(USER, {
      number: '136',
      nationalPokedexNumber: 133,
      secret: true,
    });
    expect(findMany).toHaveBeenCalledWith(
      listCall({
        AND: [
          { OR: visibility },
          {
            collectionNumber: { equals: '136', mode: 'insensitive' },
            pokedexNumbers: { has: 133 },
            isSecret: true,
          },
        ],
      }),
    );
  });

  it('keeps the visibility rule when secret=false adds its own OR', async () => {
    findMany.mockResolvedValue([]);

    await service.findAll(USER, { secret: false });
    expect(findMany).toHaveBeenCalledWith(
      listCall({
        AND: [
          { OR: visibility },
          { OR: [{ isSecret: false }, { isSecret: null }] },
        ],
      }),
    );
  });

  it('finds the personal cards with setId=personal', async () => {
    findMany.mockResolvedValue([]);

    await service.findAll(USER, { setId: 'Personal' });
    expect(findMany).toHaveBeenCalledWith(
      listCall({ AND: [{ OR: visibility }, { setId: null }] }),
    );
  });

  describe('type filter', () => {
    const typed = (id: string, types: string[]) => ({ id, types });

    it('matches types without case, then loads only the requested page', async () => {
      findMany
        .mockResolvedValueOnce([
          typed('1', ['Water']),
          typed('2', ['Fire']),
          typed('3', ['WATER']),
        ])
        .mockResolvedValueOnce([row('3'), row('1')]);

      const page = await service.findAll(USER, { type: 'water' });

      expect(findMany).toHaveBeenNthCalledWith(1, {
        where: { OR: visibility },
        select: { id: true, types: true },
        orderBy: { id: 'asc' },
      });
      expect(findMany).toHaveBeenNthCalledWith(2, {
        where: { id: { in: ['1', '3'] } },
        include: WITH_SET,
      });
      expect(page.items.map(({ id }) => id)).toEqual(['1', '3']);
      expect(page.total).toBe(2);
    });

    it('combines the type with the other filters', async () => {
      findMany.mockResolvedValueOnce([typed('1', ['Lightning'])]);
      findMany.mockResolvedValueOnce([row('1')]);

      await service.findAll(USER, {
        name: 'Pikachu',
        type: 'LIGHTNING',
        rarity: 'Rare',
      });
      expect(findMany).toHaveBeenNthCalledWith(1, {
        where: {
          AND: [
            { OR: visibility },
            {
              name: { contains: 'Pikachu', mode: 'insensitive' },
              rarity: { equals: 'Rare', mode: 'insensitive' },
            },
          ],
        },
        select: { id: true, types: true },
        orderBy: { id: 'asc' },
      });
    });

    it('paginates after filtering, not before, and reports the filtered total', async () => {
      const all = [
        typed('1', ['Water']),
        typed('2', ['Fire']),
        typed('3', ['WATER']),
        typed('4', ['Water']),
        typed('5', ['Fire']),
      ];
      findMany.mockResolvedValueOnce(all).mockResolvedValueOnce([row('3')]);
      const second = await service.findAll(USER, {
        type: 'water',
        page: 2,
        pageSize: 1,
      });
      expect(second.items.map(({ id }) => id)).toEqual(['3']);
      expect(second.total).toBe(3);

      findMany.mockResolvedValueOnce(all);
      await expect(
        service.findAll(USER, { type: 'water', page: 4, pageSize: 1 }),
      ).resolves.toMatchObject({ items: [], page: 4, total: 3 });
    });

    it('uses the default page size', async () => {
      const cards = Array.from({ length: 25 }, (_, index) =>
        typed(`card-${index}`, ['Water']),
      );
      findMany
        .mockResolvedValueOnce(cards)
        .mockResolvedValueOnce(cards.slice(0, 20).map(({ id }) => row(id)));

      const page = await service.findAll(USER, { type: 'water' });
      expect(page.items).toHaveLength(20);
      expect(page.total).toBe(25);
    });
  });

  it('propagates database failures when listing cards', async () => {
    const error = new Error('Database unavailable');
    findMany.mockRejectedValue(error);
    await expect(service.findAll(USER)).rejects.toBe(error);
    await expect(service.findAll(USER, { type: 'Fire' })).rejects.toBe(error);
  });

  describe('Prisma filters', () => {
    it('escapes wildcard characters in parameterized case-insensitive comparisons', async () => {
      const adapter = new PrismaPg({
        connectionString: 'postgresql://localhost:5432/test',
      });
      const connection = await adapter.connect();
      const queryRaw = jest.spyOn(connection, 'queryRaw').mockResolvedValue({
        columnNames: [],
        columnTypes: [],
        rows: [],
      });
      const prisma = new PrismaClient({
        adapter: {
          provider: adapter.provider,
          adapterName: adapter.adapterName,
          connect: async () => connection,
        },
      });
      const module = await Test.createTestingModule({
        providers: [CardsService, { provide: PrismaService, useValue: prisma }],
      }).compile();

      try {
        const filters = {
          name: String.raw`Pokémon%`,
          setId: String.raw`set_1`,
          rarity: String.raw`a\\b`,
          supertype: "a' OR true --",
          // `type` lit sans transaction : la requete part en un seul appel mocke.
          type: 'fire',
        };
        await module.get(CardsService).findAll(USER, filters);
        expect(queryRaw).toHaveBeenCalledTimes(1);
        const { sql } = queryRaw.mock.calls[0][0];
        expect(sql.match(/\bILIKE\b/g)).toHaveLength(4);
        expect(sql).not.toContain(filters.supertype);
        expect(queryRaw.mock.calls[0][0].args).toEqual(
          expect.arrayContaining([
            String.raw`Pokémon\%`,
            String.raw`set\_1`,
            String.raw`a\\\\b`,
            filters.supertype,
            USER,
          ]),
        );
        queryRaw.mockClear();
        await module
          .get(CardsService)
          .match(USER, { name: String.raw`a%_\b` }, { page: 1, pageSize: 10 });
        expect(queryRaw.mock.calls.flatMap(([query]) => query.args)).toContain(
          String.raw`a\%\_\\b`,
        );
        queryRaw.mockClear();
        await module
          .get(CardsService)
          .match(
            USER,
            { name: 'absent', collectorNumber: '0001/198' },
            { page: 1, pageSize: 10 },
          );
        const [numberQuery] = queryRaw.mock.calls[0];
        expect(numberQuery.sql).toContain('collection_number ~');
        expect(numberQuery.sql).not.toContain('^0*1');
        expect(numberQuery.args).toEqual([USER, '^0*1(/[0-9]+)?$']);
      } finally {
        await prisma.$disconnect();
        await module.close();
      }
    });
  });

  it('fetches a card in the Android shape using its ID', async () => {
    const id = "swsh3-136' OR true --";
    findUnique.mockResolvedValue(
      row(id, { name: 'Eevee', collectionNumber: '136', rarity: null }),
    );

    await expect(service.findById(USER, id)).resolves.toMatchObject({
      id,
      name: 'Eevee',
      number: '136',
      rarity: null,
      setName: 'Base',
    });
    expect(findUnique).toHaveBeenCalledWith({
      where: { id, OR: visibility },
      include: WITH_SET,
    });
  });

  it('rejects invalid IDs without querying', async () => {
    await expect(service.findById(USER, '..')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('reports a missing card with the CARD_NOT_FOUND code', async () => {
    findUnique.mockResolvedValue(null);
    const failure = await service.findById(USER, 'missing').catch((e) => e);
    expect(failure).toBeInstanceOf(NotFoundException);
    expect(failure.getResponse()).toMatchObject({ code: 'CARD_NOT_FOUND' });
  });

  it('propagates database failures', async () => {
    const error = new Error('Database unavailable');
    findUnique.mockRejectedValue(error);
    await expect(service.findById(USER, 'card')).rejects.toBe(error);
  });
});
