import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CardsService } from './cards.service';

const USER = 'user-a';
const visibility = [{ ownerId: null }, { ownerId: USER }];

describe('CardsService', () => {
  let service: CardsService;
  const findMany = jest.fn();
  const findUnique = jest.fn();

  beforeEach(async () => {
    findMany.mockReset();
    findUnique.mockReset();
    const module = await Test.createTestingModule({
      providers: [
        CardsService,
        {
          provide: PrismaService,
          useValue: { card: { findMany, findUnique } },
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
      .mockResolvedValueOnce([{ id: 'fraction' }]);

    await expect(
      service.match(
        USER,
        { name: 'Eevee', pokedexNumber: 133, collectorNumber: '0136/0201' },
        { page: 2, pageSize: 1 },
      ),
    ).resolves.toEqual({
      data: [{ id: 'fraction' }],
      page: 2,
      pageSize: 1,
      total: 5,
    });
    expect(findMany.mock.calls[1][0].where.id.in).toEqual(['fraction']);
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
      .mockResolvedValueOnce([{ id: 'b' }, { id: 'A' }]);
    await expect(
      service.match(
        USER,
        { name: 'absent', collectorNumber: '00/000' },
        { page: 1, pageSize: 10 },
      ),
    ).resolves.toEqual({
      data: [{ id: 'A' }, { id: 'b' }],
      page: 1,
      pageSize: 10,
      total: 2,
    });
  });

  it('escapes wildcard characters in scan names and skips empty pages', async () => {
    findMany.mockResolvedValue([]);
    await expect(
      service.match(
        USER,
        { name: String.raw`a%_\b` },
        { page: 1, pageSize: 10 },
      ),
    ).resolves.toEqual({ data: [], page: 1, pageSize: 10, total: 0 });
    expect(findMany.mock.calls[0][0].where.AND[1].OR).toEqual([
      { name: { contains: String.raw`a\%\_\\b`, mode: 'insensitive' } },
    ]);
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('fetches the first 20 cards ordered by ID by default', async () => {
    const cards = Array.from({ length: 20 }, (_, index) => ({
      id: `card-${index}`,
    }));
    findMany.mockResolvedValue(cards);

    await expect(service.findAll(USER)).resolves.toEqual(cards);
    expect(findMany).toHaveBeenCalledWith({
      where: { OR: visibility },
      select: { id: true },
      orderBy: { id: 'asc' },
      skip: 0,
      take: 20,
    });
  });

  it('returns an empty list when there are no cards', async () => {
    findMany.mockResolvedValue([]);
    await expect(service.findAll(USER)).resolves.toEqual([]);
  });

  it.each(['name', 'setId', 'rarity', 'supertype'])(
    'filters by %s without case sensitivity',
    async (filter) => {
      const cards = [{ id: 'card-1' }];
      findMany.mockResolvedValue(cards);

      await expect(
        service.findAll(USER, { [filter]: 'Example' }),
      ).resolves.toEqual(cards);
      expect(findMany).toHaveBeenCalledWith({
        where: {
          OR: visibility,
          [filter]: { equals: 'Example', mode: 'insensitive' },
        },
        select: { id: true },
        orderBy: { id: 'asc' },
        skip: 0,
        take: 20,
      });
    },
  );

  it('combines scalar filters and matches types case insensitively', async () => {
    findMany.mockResolvedValue([
      { id: 'card-1', types: ['Water', 'Lightning'] },
      { id: 'card-2', types: ['Fire'] },
      { id: 'card-3', types: [] },
    ]);

    await expect(
      service.findAll(USER, { name: 'Pikachu', type: 'LIGHTNING', rarity: '' }),
    ).resolves.toEqual([{ id: 'card-1' }]);
    expect(findMany).toHaveBeenCalledWith({
      where: {
        OR: visibility,
        name: { equals: 'Pikachu', mode: 'insensitive' },
        rarity: { equals: '', mode: 'insensitive' },
      },
      select: { id: true, types: true },
      orderBy: { id: 'asc' },
    });
  });

  it('matches types without scalar filters', async () => {
    findMany.mockResolvedValue([
      { id: 'card-1', types: ['Water'] },
      { id: 'card-2', types: ['Fire'] },
    ]);

    await expect(service.findAll(USER, { type: 'water' })).resolves.toEqual([
      { id: 'card-1' },
    ]);
    expect(findMany).toHaveBeenCalledWith({
      where: { OR: visibility },
      select: { id: true, types: true },
      orderBy: { id: 'asc' },
    });
  });

  it('paginates type matches after filtering, not before', async () => {
    findMany.mockResolvedValue([
      { id: '1', types: ['Water'] },
      { id: '2', types: ['Fire'] },
      { id: '3', types: ['WATER'] },
      { id: '4', types: ['Water'] },
      { id: '5', types: ['Fire'] },
    ]);

    await expect(
      service.findAll(USER, { type: 'water', page: 2, pageSize: 1 }),
    ).resolves.toEqual([{ id: '3' }]);
    await expect(
      service.findAll(USER, { type: 'water', page: 4, pageSize: 1 }),
    ).resolves.toEqual([]);
  });

  it('uses the default page size for type matches', async () => {
    const cards = Array.from({ length: 25 }, (_, index) => ({
      id: `card-${index}`,
      types: ['Water'],
    }));
    findMany.mockResolvedValue(cards);

    await expect(service.findAll(USER, { type: 'water' })).resolves.toEqual(
      cards.slice(0, 20).map(({ id }) => ({ id })),
    );
    await expect(
      service.findAll(USER, { type: 'water', page: 2 }),
    ).resolves.toEqual(cards.slice(20).map(({ id }) => ({ id })));
  });

  it('propagates database failures when filtering cards', async () => {
    const error = new Error('Database unavailable');
    findMany.mockRejectedValue(error);
    await expect(service.findAll(USER, { type: 'Fire' })).rejects.toBe(error);
    await expect(service.findAll(USER, { name: 'Fire' })).rejects.toBe(error);
  });

  describe('CardsService Prisma filters', () => {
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
          type: 'fire',
        };
        await expect(
          module.get(CardsService).findAll(USER, filters),
        ).resolves.toEqual([]);
        expect(queryRaw).toHaveBeenCalledTimes(1);
        const query = queryRaw.mock.calls[0][0];
        expect(query.sql.match(/\bILIKE\b/g)).toHaveLength(4);
        expect(query.sql).not.toContain(filters.supertype);
        expect(query.args).toEqual(
          expect.arrayContaining([
            String.raw`Pokémon\%`,
            String.raw`set\_1`,
            String.raw`a\\\\b`,
            filters.supertype,
            USER,
          ]),
        );

        queryRaw.mockClear();
        await module.get(CardsService).findAll(USER, { name: '' });
        expect(queryRaw).toHaveBeenCalledTimes(1);
        expect(queryRaw.mock.calls[0][0].sql).toMatch(/\bILIKE\b/);
        expect(queryRaw.mock.calls[0][0].args).toContain('');

        queryRaw.mockClear();
        await module
          .get(CardsService)
          .match(USER, { name: String.raw`a%_\b` }, { page: 1, pageSize: 10 });
        expect(queryRaw.mock.calls.flatMap(([query]) => query.args)).toContain(
          String.raw`a\%\_\\b`,
        );
      } finally {
        await prisma.$disconnect();
        await module.close();
      }
    });
  });

  it('propagates database failures when fetching cards', async () => {
    const error = new Error('Database unavailable');
    findMany.mockRejectedValue(error);
    await expect(service.findAll(USER)).rejects.toBe(error);
  });

  it('fetches a card using its ID', async () => {
    const id = "swsh3-136' OR true --";
    const card = { id, name: 'Eevee', collectionNumber: '136', rarity: null };
    findUnique.mockResolvedValue(card);

    await expect(service.findById(USER, id)).resolves.toEqual(card);
    expect(findUnique).toHaveBeenCalledWith({
      where: { id, OR: visibility },
    });
  });

  it('rejects invalid IDs without querying', async () => {
    await expect(service.findById(USER, '..')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('reports a missing card', async () => {
    findUnique.mockResolvedValue(null);
    await expect(service.findById(USER, 'missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('propagates database failures', async () => {
    const error = new Error('Database unavailable');
    findUnique.mockRejectedValue(error);
    await expect(service.findById(USER, 'card')).rejects.toBe(error);
  });
});
