import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CatalogVerifier } from '../collection/catalog-verifier';
import { TooManyRequestsException } from '../common/api-errors';
import {
  CatalogVerifyRateLimiter,
  MemoryWindowCounter,
} from '../collection/catalog-verify-rate-limiter';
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
  const queryRaw = jest.fn();
  const verifyCardByCriteria = jest.fn();
  const transaction = jest.fn((operations: Promise<unknown>[]) =>
    Promise.all(operations),
  );

  beforeEach(async () => {
    findMany.mockReset();
    findUnique.mockReset();
    queryRaw.mockReset().mockResolvedValue([]);
    transaction.mockClear();
    verifyCardByCriteria.mockReset().mockResolvedValue({ status: 'absent' });
    const module = await Test.createTestingModule({
      providers: [
        CardsService,
        {
          provide: PrismaService,
          useValue: {
            card: { findMany, findUnique },
            $queryRaw: queryRaw,
            $transaction: transaction,
          },
        },
        { provide: CatalogVerifier, useValue: { verifyCardByCriteria } },
        {
          provide: CatalogVerifyRateLimiter,
          useFactory: () =>
            new CatalogVerifyRateLimiter(new MemoryWindowCounter(), 30),
        },
      ],
    }).compile();
    service = module.get(CardsService);
  });

  it('loads only the ranked page and preserves its order and total', async () => {
    queryRaw.mockResolvedValue([{ ids: ['fraction', 'set'], total: 5n }]);
    findMany.mockResolvedValue([row('set'), row('fraction')]);

    await expect(
      service.match(
        USER,
        { name: 'Eevee', pokedexNumber: 133, collectorNumber: '0136/0201' },
        { page: 2, pageSize: 2 },
      ),
    ).resolves.toEqual({
      items: [
        expect.objectContaining({
          id: 'fraction',
          setName: 'Base',
          printedTotal: null,
        }),
        expect.objectContaining({ id: 'set' }),
      ],
      page: 2,
      pageSize: 2,
      total: 5,
    });
    expect(findMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['fraction', 'set'] },
        status: 'active',
        OR: visibility,
      },
      include: WITH_SET,
    });
    expect(queryRaw.mock.calls[0].slice(1)).toEqual([
      'Eevee',
      133,
      '^0*136(/[0-9]+)?$',
      '201',
      USER,
      2,
      2,
    ]);
  });

  it('normalizes zero-padded zero in the number query', async () => {
    findMany.mockResolvedValue([row('b'), row('A')]);
    queryRaw.mockResolvedValue([{ ids: ['A', 'b'], total: 2n }]);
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
    expect(queryRaw.mock.calls[0].slice(1, 5)).toEqual([
      'absent',
      null,
      '^0*0(/[0-9]+)?$',
      '0',
    ]);
  });

  it('passes scan names as parameters and skips empty pages', async () => {
    queryRaw.mockResolvedValue([{ ids: [], total: 7n }]);
    await expect(
      service.match(
        USER,
        { name: String.raw`a%_\b` },
        { page: 1, pageSize: 10 },
      ),
    ).resolves.toEqual({ items: [], page: 1, pageSize: 10, total: 7 });
    expect(queryRaw.mock.calls[0][1]).toBe(String.raw`a%_\b`);
    expect(findMany).not.toHaveBeenCalled();
  });

  // Premiere lecture : seulement les colonnes utiles a l'ordre et a `type` ; la page
  // demandee est ensuite chargee en entier (voir `findAll`).
  const SORT_COLUMNS = {
    id: true,
    name: true,
    setId: true,
    collectionNumber: true,
    types: true,
  };
  const listCall = (where: unknown) => ({ where, select: SORT_COLUMNS });
  const pageCall = (ids: string[]) => ({
    where: { id: { in: ids } },
    include: WITH_SET,
  });
  const sortable = (
    id: string,
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    id,
    name: `Card ${id}`,
    setId: 'base1',
    collectionNumber: '1',
    types: [],
    ...overrides,
  });

  it('returns a page in the Android shape, 20 per page by default', async () => {
    findMany
      .mockResolvedValueOnce([sortable('base1-1'), sortable('base1-10')])
      .mockResolvedValueOnce([row('base1-10'), row('base1-1')]);

    const page = await service.findAll(USER);

    expect(page).toMatchObject({ page: 1, pageSize: 20, total: 2 });
    expect(page.items.map(({ id }) => id)).toEqual(['base1-1', 'base1-10']);
    expect(page.items[0]).toMatchObject({
      setName: 'Base',
      printedTotal: null,
      number: '1',
      isLocal: false,
      isSecret: null,
      availableFinishes: ['normal', 'holo', 'reverse'],
    });
    expect(findMany).toHaveBeenNthCalledWith(1, listCall({ OR: visibility }));
    expect(findMany).toHaveBeenNthCalledWith(
      2,
      pageCall(['base1-1', 'base1-10']),
    );
  });

  it('returns an empty page when there are no cards', async () => {
    findMany.mockResolvedValue([]);
    await expect(service.findAll(USER)).resolves.toEqual({
      items: [],
      page: 1,
      pageSize: 20,
      total: 0,
    });
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('puts the collection number 2 before 10, set by set', async () => {
    findMany
      .mockResolvedValueOnce([
        sortable('sv3pt5-10', { setId: 'sv3pt5', collectionNumber: '10' }),
        sortable('sv3pt5-2', { setId: 'sv3pt5', collectionNumber: '2' }),
        sortable('base1-100', { setId: 'base1', collectionNumber: '100' }),
      ])
      .mockResolvedValueOnce([]);

    await service.findAll(USER);

    expect(findMany).toHaveBeenNthCalledWith(
      2,
      pageCall(['base1-100', 'sv3pt5-2', 'sv3pt5-10']),
    );
  });

  it('skips the previous pages and keeps the total of all pages', async () => {
    findMany
      .mockResolvedValueOnce(
        ['a', 'b', 'c', 'd', 'e'].map((id, index) =>
          sortable(id, { collectionNumber: String(index + 1) }),
        ),
      )
      .mockResolvedValueOnce([row('c'), row('d')]);

    const page = await service.findAll(USER, { page: 2, pageSize: 2 });

    expect(findMany).toHaveBeenNthCalledWith(2, pageCall(['c', 'd']));
    expect(page).toMatchObject({ page: 2, pageSize: 2, total: 5 });
    expect(page.items.map(({ id }) => id)).toEqual(['c', 'd']);
  });

  it('returns an empty page past the end, with the real total', async () => {
    findMany.mockResolvedValueOnce([sortable('a'), sortable('b')]);
    await expect(
      service.findAll(USER, { page: 4, pageSize: 1 }),
    ).resolves.toEqual({ items: [], page: 4, pageSize: 1, total: 2 });
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('orders by name then ID with sort=name_asc, and sort=relevance keeps the natural order', async () => {
    const rows = [
      sortable('z-1', { name: 'pikachu', collectionNumber: '1' }),
      sortable('a-2', { name: 'Eevee', collectionNumber: '2' }),
      sortable('a-1', { name: 'Eevee', collectionNumber: '9' }),
    ];
    findMany.mockResolvedValue(rows);

    await service.findAll(USER, { sort: 'name_asc' });
    expect(findMany).toHaveBeenNthCalledWith(
      2,
      pageCall(['a-1', 'a-2', 'z-1']),
    );

    findMany.mockClear();
    await service.findAll(USER, { sort: 'relevance' });
    expect(findMany).toHaveBeenNthCalledWith(
      2,
      pageCall(['z-1', 'a-2', 'a-1']),
    );
  });

  it.each(['setId', 'rarity', 'supertype'])(
    'filters by %s without case sensitivity',
    async (filter) => {
      findMany.mockResolvedValue([sortable('card-1')]);

      await service.findAll(USER, { [filter]: 'Example' });
      expect(findMany).toHaveBeenNthCalledWith(
        1,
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
            collectionNumber: { endsWith: '136' },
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

  describe('finish filter', () => {
    it.each([
      ['normal', 'hasNormal'],
      ['holo', 'hasHolo'],
      ['reverse', 'hasReverse'],
    ] as const)(
      'keeps the cards offered in %s: only an explicit false removes it',
      async (finish, column) => {
        findMany.mockResolvedValue([]);

        await service.findAll(USER, { finish });

        expect(findMany).toHaveBeenCalledWith(
          listCall({
            AND: [
              { OR: visibility },
              { OR: [{ [column]: true }, { [column]: null }] },
            ],
          }),
        );
      },
    );

    it('combines the finish with the number and the secret filter', async () => {
      findMany.mockResolvedValue([]);

      await service.findAll(USER, {
        finish: 'holo',
        number: '4',
        secret: false,
      });

      expect(findMany).toHaveBeenCalledWith(
        listCall({
          AND: [
            { OR: visibility },
            {
              collectionNumber: { endsWith: '4' },
              OR: [{ isSecret: false }, { isSecret: null }],
            },
            { OR: [{ hasHolo: true }, { hasHolo: null }] },
          ],
        }),
      );
    });
  });

  describe('type filter', () => {
    const typed = (id: string, types: string[]) => sortable(id, { types });

    it('matches types without case, then loads only the requested page', async () => {
      findMany
        .mockResolvedValueOnce([
          typed('1', ['Water']),
          typed('2', ['Fire']),
          typed('3', ['WATER']),
        ])
        .mockResolvedValueOnce([row('3'), row('1')]);

      const page = await service.findAll(USER, { type: 'water' });

      expect(findMany).toHaveBeenNthCalledWith(1, listCall({ OR: visibility }));
      expect(findMany).toHaveBeenNthCalledWith(2, pageCall(['1', '3']));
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
      expect(findMany).toHaveBeenNthCalledWith(
        1,
        listCall({
          AND: [
            { OR: visibility },
            {
              name: { contains: 'Pikachu', mode: 'insensitive' },
              rarity: { equals: 'Rare', mode: 'insensitive' },
            },
          ],
        }),
      );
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
        .mockResolvedValueOnce(cards.map((c) => row(c.id as string)));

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
        providers: [
          CardsService,
          { provide: PrismaService, useValue: prisma },
          { provide: CatalogVerifier, useValue: { verifyCardByCriteria } },
          {
            provide: CatalogVerifyRateLimiter,
            useFactory: () =>
              new CatalogVerifyRateLimiter(new MemoryWindowCounter(), 30),
          },
          {
            provide: CatalogVerifyRateLimiter,
            useFactory: () =>
              new CatalogVerifyRateLimiter(new MemoryWindowCounter(), 30),
          },
        ],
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
      } finally {
        await prisma.$disconnect();
        await module.close();
      }
    });
  });

  describe('precise search verified at Cardex', () => {
    const precise = { setId: 'swsh3', name: 'Eevee', number: '136' };
    const eevee = () =>
      sortable('swsh3-136', { setId: 'swsh3', collectionNumber: '136' });

    it('verifies then searches again and returns the found card', async () => {
      findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([eevee()])
        .mockResolvedValueOnce([row('swsh3-136')]);
      verifyCardByCriteria.mockResolvedValue({ status: 'found' });

      const page = await service.findAll(USER, precise);

      expect(verifyCardByCriteria).toHaveBeenCalledTimes(1);
      expect(verifyCardByCriteria).toHaveBeenCalledWith(precise);
      expect(page).toMatchObject({ page: 1, total: 1 });
      expect(page.items.map(({ id }) => id)).toEqual(['swsh3-136']);
      expect(findMany).toHaveBeenCalledTimes(3);
    });

    it('searches only once more, even when the second result is still empty', async () => {
      findMany.mockResolvedValue([]);
      verifyCardByCriteria.mockResolvedValue({ status: 'found' });

      await expect(service.findAll(USER, precise)).resolves.toMatchObject({
        items: [],
        total: 0,
      });
      expect(verifyCardByCriteria).toHaveBeenCalledTimes(1);
      expect(findMany).toHaveBeenCalledTimes(2);
    });

    it('returns the empty page when Cardex says absent', async () => {
      findMany.mockResolvedValue([]);

      await expect(service.findAll(USER, precise)).resolves.toEqual({
        items: [],
        page: 1,
        pageSize: 20,
        total: 0,
      });
      expect(verifyCardByCriteria).toHaveBeenCalledTimes(1);
      expect(findMany).toHaveBeenCalledTimes(1);
    });

    it('answers 429 on the 31st verification of an account and does not ask catalog-sync', async () => {
      findMany.mockResolvedValue([]);

      for (let i = 0; i < 30; i += 1) await service.findAll(USER, precise);
      await expect(service.findAll(USER, precise)).rejects.toBeInstanceOf(
        TooManyRequestsException,
      );

      expect(verifyCardByCriteria).toHaveBeenCalledTimes(30);
    });

    it('counts each account on its own', async () => {
      findMany.mockResolvedValue([]);
      for (let i = 0; i < 30; i += 1) await service.findAll(USER, precise);

      await expect(service.findAll('user-b', precise)).resolves.toMatchObject({
        total: 0,
      });
    });

    it('uses none of the limit when the search finds the card, even after 100 searches', async () => {
      for (let i = 0; i < 100; i += 1) {
        findMany
          .mockResolvedValueOnce([eevee()])
          .mockResolvedValueOnce([row('swsh3-136')]);
        await expect(service.findAll(USER, precise)).resolves.toMatchObject({
          total: 1,
        });
      }

      expect(verifyCardByCriteria).not.toHaveBeenCalled();
    });

    it('fails with 503 when the verification is unavailable, never an empty page', async () => {
      findMany.mockResolvedValue([]);
      verifyCardByCriteria.mockResolvedValue({ status: 'unavailable' });

      await expect(service.findAll(USER, precise)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    });

    it('never verifies when the first search finds cards', async () => {
      findMany
        .mockResolvedValueOnce([eevee()])
        .mockResolvedValueOnce([row('swsh3-136')]);

      await service.findAll(USER, precise);

      expect(verifyCardByCriteria).not.toHaveBeenCalled();
    });

    it.each([
      ['setId', { name: 'Eevee', number: '136' }],
      ['name', { setId: 'swsh3', number: '136' }],
      ['number', { setId: 'swsh3', name: 'Eevee' }],
      ['a name that is empty', { setId: 'swsh3', name: '', number: '136' }],
    ])('never verifies without %s', async (_label, filters) => {
      findMany.mockResolvedValue([]);

      await service.findAll(USER, filters);

      expect(verifyCardByCriteria).not.toHaveBeenCalled();
    });

    it('never verifies for page 2', async () => {
      findMany.mockResolvedValue([]);

      await service.findAll(USER, { ...precise, page: 2 });

      expect(verifyCardByCriteria).not.toHaveBeenCalled();
    });

    it('never verifies for a scan search', async () => {
      queryRaw.mockResolvedValue([{ ids: [], total: 0n }]);

      await service.findAll(USER, { ...precise, collectorNumber: '136/189' });
      await service.findAll(USER, { ...precise, pokedexNumber: 133 });

      expect(verifyCardByCriteria).not.toHaveBeenCalled();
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
      isSecret: null,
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
