import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CardsService } from './cards.service';

describe('CardsService', () => {
  let service: CardsService;
  const findMany = jest.fn();
  const findUnique = jest.fn();
  const queryRaw = jest.fn();

  beforeEach(async () => {
    findMany.mockReset();
    findUnique.mockReset();
    queryRaw.mockReset();
    const module = await Test.createTestingModule({
      providers: [
        CardsService,
        {
          provide: PrismaService,
          useValue: { card: { findMany, findUnique }, $queryRaw: queryRaw },
        },
      ],
    }).compile();
    service = module.get(CardsService);
  });

  it('fetches all cards ordered by ID', async () => {
    const cards = Array.from({ length: 25 }, (_, index) => ({
      id: `card-${index}`,
    }));
    findMany.mockResolvedValue(cards);

    await expect(service.findAll()).resolves.toEqual(cards);
    expect(findMany).toHaveBeenCalledWith({
      select: { id: true },
      orderBy: { id: 'asc' },
    });
  });

  it('returns an empty list when there are no cards', async () => {
    findMany.mockResolvedValue([]);
    await expect(service.findAll()).resolves.toEqual([]);
  });

  it.each(['name', 'setId', 'rarity', 'supertype'])(
    'filters by %s without case sensitivity',
    async (filter) => {
      const cards = [{ id: 'card-1' }];
      queryRaw.mockResolvedValue(cards);

      await expect(service.findAll({ [filter]: 'Example' })).resolves.toEqual(
        cards,
      );
      expect(queryRaw).toHaveBeenCalledTimes(1);
    },
  );

  it('combines scalar filters and matches types case insensitively', async () => {
    queryRaw.mockResolvedValue([
      { id: 'card-1', types: ['Water', 'Lightning'] },
      { id: 'card-2', types: ['Fire'] },
      { id: 'card-3', types: [] },
    ]);

    await expect(
      service.findAll({ name: 'Pikachu', type: 'LIGHTNING', rarity: '' }),
    ).resolves.toEqual([{ id: 'card-1' }]);
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it('matches types without scalar filters', async () => {
    findMany.mockResolvedValue([
      { id: 'card-1', types: ['Water'] },
      { id: 'card-2', types: ['Fire'] },
    ]);

    await expect(service.findAll({ type: 'water' })).resolves.toEqual([
      { id: 'card-1' },
    ]);
    expect(findMany).toHaveBeenCalledWith({
      select: { id: true, types: true },
      orderBy: { id: 'asc' },
    });
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('propagates database failures when filtering cards', async () => {
    const error = new Error('Database unavailable');
    findMany.mockRejectedValue(error);
    await expect(service.findAll({ type: 'Fire' })).rejects.toBe(error);
    queryRaw.mockRejectedValue(error);
    await expect(service.findAll({ name: 'Fire' })).rejects.toBe(error);
  });

  describe('CardsService SQL filters', () => {
    it('sends literal values in parameterized case-insensitive equality comparisons', async () => {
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
          module.get(CardsService).findAll(filters),
        ).resolves.toEqual([]);
        expect(queryRaw).toHaveBeenCalledTimes(1);
        const query = queryRaw.mock.calls[0][0];
        expect(query.sql).toMatch(
          /SELECT "id", "types" FROM "catalog"\."cards"/,
        );
        expect(query.sql).toMatch(/LOWER\("name"\) = LOWER\(\$1\)/);
        expect(query.sql).toMatch(/LOWER\("setId"\) = LOWER\(\$2\)/);
        expect(query.sql).toMatch(/LOWER\("rarity"\) = LOWER\(\$3\)/);
        expect(query.sql).toMatch(/LOWER\("supertype"\) = LOWER\(\$4\)/);
        expect(query.sql.match(/\bAND\b/g)).toHaveLength(3);
        expect(query.sql).toMatch(/ORDER BY "id" ASC/);
        expect(query.args).toEqual([
          filters.name,
          filters.setId,
          filters.rarity,
          filters.supertype,
        ]);

        queryRaw.mockClear();
        await module.get(CardsService).findAll({ name: '' });
        expect(queryRaw).toHaveBeenCalledTimes(1);
        expect(queryRaw.mock.calls[0][0].sql).toMatch(
          /SELECT "id" FROM "catalog"\."cards" WHERE LOWER\("name"\) = LOWER\(\$1\)/,
        );
        expect(queryRaw.mock.calls[0][0].args).toEqual(['']);
      } finally {
        await prisma.$disconnect();
        await module.close();
      }
    });
  });

  it('propagates database failures when fetching cards', async () => {
    const error = new Error('Database unavailable');
    findMany.mockRejectedValue(error);
    await expect(service.findAll()).rejects.toBe(error);
  });

  it('fetches a card using its ID', async () => {
    const id = "swsh3-136' OR true --";
    const card = { id };
    findUnique.mockResolvedValue(card);

    await expect(service.findById(id)).resolves.toEqual(card);
    expect(findUnique).toHaveBeenCalledWith({
      where: { id },
      select: { id: true },
    });
  });

  it('rejects invalid IDs without querying', async () => {
    await expect(service.findById('..')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('reports a missing card', async () => {
    findUnique.mockResolvedValue(null);
    await expect(service.findById('missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('propagates database failures', async () => {
    const error = new Error('Database unavailable');
    findUnique.mockRejectedValue(error);
    await expect(service.findById('card')).rejects.toBe(error);
  });
});
