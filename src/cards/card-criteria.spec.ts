import { BadRequestException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import {
  buildCardWhere,
  CARD_CRITERIA_NAMES,
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  PAGINATION_NAMES,
  readCardCriteria,
  readPagination,
} from './card-criteria';

describe('readCardCriteria', () => {
  it('returns no criterion when the query has none', () => {
    expect(readCardCriteria({})).toEqual({});
  });

  it('parses every card criterion and trims the text', () => {
    expect(
      readCardCriteria({
        name: ' eev ',
        setId: 'swsh3',
        supertype: 'Pokémon',
        rarity: 'Rare',
        number: '136',
        nationalPokedexNumber: '133',
        secret: 'false',
      }),
    ).toEqual({
      name: 'eev',
      setId: 'swsh3',
      supertype: 'Pokémon',
      rarity: 'Rare',
      number: '136',
      nationalPokedexNumber: 133,
      secret: false,
    });
    expect(readCardCriteria({ secret: 'true' })).toEqual({ secret: true });
  });

  it('ignores names it does not own', () => {
    expect(readCardCriteria({ page: '2', finish: 'holo' })).toEqual({});
  });

  it.each([
    [{ name: '' }, 'Query parameter name must be a non-empty string'],
    [{ setId: '   ' }, 'Query parameter setId must be a non-empty string'],
    [{ rarity: ['a', 'b'] }, 'Query parameter rarity must be a single string'],
    [{ number: null }, 'Query parameter number must be a single string'],
    [
      { nationalPokedexNumber: '0' },
      'Query parameter nationalPokedexNumber must be an integer between 1 and 2147483647',
    ],
    [
      { nationalPokedexNumber: '1.5' },
      'Query parameter nationalPokedexNumber must be an integer between 1 and 2147483647',
    ],
    [
      { nationalPokedexNumber: '2147483648' },
      'Query parameter nationalPokedexNumber must be an integer between 1 and 2147483647',
    ],
    [
      { nationalPokedexNumber: '9999999999999999999' },
      'Query parameter nationalPokedexNumber must be an integer between 1 and 2147483647',
    ],
    [{ secret: 'yes' }, 'Query parameter secret must be one of: true, false'],
  ])('rejects the invalid criterion %j', (query, message) => {
    expect(() => readCardCriteria(query)).toThrow(
      new BadRequestException(message),
    );
  });

  it('lists the criteria it reads', () => {
    expect([...CARD_CRITERIA_NAMES].sort()).toEqual([
      'name',
      'nationalPokedexNumber',
      'number',
      'rarity',
      'secret',
      'setId',
      'supertype',
    ]);
  });
});

describe('readPagination', () => {
  it('defaults to the first page of 20', () => {
    expect(DEFAULT_PAGE_SIZE).toBe(20);
    expect(MAX_PAGE_SIZE).toBe(100);
    expect(readPagination({})).toEqual({ page: 1, pageSize: 20 });
  });

  it('reads each parameter independently', () => {
    expect(readPagination({ page: '3' })).toEqual({ page: 3, pageSize: 20 });
    expect(readPagination({ pageSize: '100' })).toEqual({
      page: 1,
      pageSize: 100,
    });
  });

  it.each([
    { page: '0' },
    { page: '-1' },
    { page: '1.5' },
    { page: ['1', '2'] },
    { page: '9999999999999999' },
    { page: '2147483648', pageSize: '2' },
    { pageSize: '0' },
    { pageSize: '101' },
    { pageSize: '' },
  ])('rejects the invalid pagination %j', (query) => {
    expect(() => readPagination(query)).toThrow(BadRequestException);
  });

  it('lists the pagination names', () => {
    expect([...PAGINATION_NAMES]).toEqual(['page', 'pageSize']);
  });
});

describe('buildCardWhere', () => {
  it('builds no condition without criteria', () => {
    expect(buildCardWhere({})).toEqual({});
  });

  it('searches the name by content and the other texts by equality', () => {
    // Pas de caractere special ici : l'echappement est teste plus bas.
    expect(
      buildCardWhere({
        name: 'eev',
        setId: 'swsh3',
        supertype: 'Pokémon',
        rarity: 'Rare',
        number: '136',
      }),
    ).toEqual({
      name: { contains: 'eev', mode: 'insensitive' },
      setId: { equals: 'swsh3', mode: 'insensitive' },
      supertype: { equals: 'Pokémon', mode: 'insensitive' },
      rarity: { equals: 'Rare', mode: 'insensitive' },
      collectionNumber: { equals: '136', mode: 'insensitive' },
    });
  });

  it('matches a Pokédex number and treats an unknown secret flag as not secret', () => {
    expect(buildCardWhere({ nationalPokedexNumber: 133 })).toEqual({
      pokedexNumbers: { has: 133 },
    });
    expect(buildCardWhere({ secret: true })).toEqual({ isSecret: true });
    expect(buildCardWhere({ secret: false })).toEqual({
      OR: [{ isSecret: false }, { isSecret: null }],
    });
  });

  it('escapes the wildcards of the content and equality searches', () => {
    expect(
      buildCardWhere({ name: '50%_', setId: 'set_1', rarity: '100%' }),
    ).toEqual({
      name: { contains: String.raw`50\%\_`, mode: 'insensitive' },
      setId: { equals: String.raw`set\_1`, mode: 'insensitive' },
      rarity: { equals: String.raw`100\%`, mode: 'insensitive' },
    });
  });

  describe('against the real Prisma query builder', () => {
    it('sends every text as a parameter with its wildcards escaped', async () => {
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
      try {
        const where = buildCardWhere({
          name: String.raw`100%_a\b`,
          setId: 'set_1',
          rarity: "a' OR true --",
        });
        await prisma.card.findMany({ where });
        const query = queryRaw.mock.calls[0][0];
        expect(query.sql.match(/\bILIKE\b/g)).toHaveLength(3);
        expect(query.sql).not.toContain("a' OR true --");
        expect(query.args).toEqual(
          expect.arrayContaining([
            String.raw`100\%\_a\\b`,
            String.raw`set\_1`,
            "a' OR true --",
          ]),
        );
      } finally {
        await prisma.$disconnect();
      }
    });
  });
});
