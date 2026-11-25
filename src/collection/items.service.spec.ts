import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { TooManyRequestsException } from '../common/api-errors';
import { CatalogVerifier } from './catalog-verifier';
import {
  CatalogVerifyRateLimiter,
  MemoryWindowCounter,
} from './catalog-verify-rate-limiter';
import type { VerificationResult } from './catalog-verifier';
import { ItemsService } from './items.service';
import type { ItemFilters } from './item-input.pipes';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const CARD = {
  id: 'swsh3-136',
  providerId: 'swsh3-136',
  ownerId: null,
  setId: 'swsh3',
  set: { name: 'Darkness Ablaze', total: 189 },
  name: 'Eevee',
  collectionNumber: '136',
  pokedexNumbers: [133],
  rarity: 'Rare',
  supertype: 'Pokémon',
  types: ['Colorless'],
  subtypes: [],
  evolvesFrom: null,
  imageSmall: null,
  imageLarge: null,
  isSecret: false,
  hasNormal: null,
  hasHolo: null,
  hasReverse: null,
  status: 'active',
  updatedAt: new Date('2026-11-04T10:00:00Z'),
};
const CATALOG_CARD = {
  id: CARD.id,
  ownerId: null,
  status: 'active',
  hasNormal: null,
  hasHolo: null,
  hasReverse: null,
};

const baseFilters: ItemFilters = {
  sort: 'name',
  page: 1,
  pageSize: 20,
};

function row(over: Record<string, unknown> = {}) {
  return {
    id: 1,
    userId: USER_A,
    cardId: CARD.id,
    finish: 'holo',
    quantity: 3,
    scanned: false,
    cover: false,
    card: CARD,
    ...over,
  };
}

class FakeVerifier extends CatalogVerifier {
  calls: string[] = [];
  constructor(private readonly verdict: VerificationResult) {
    super();
  }
  verifyCard(cardId: string): Promise<VerificationResult> {
    this.calls.push(cardId);
    return Promise.resolve(this.verdict);
  }
  criteriaCalls: unknown[] = [];
  verifyCardByCriteria(criteria: unknown): Promise<VerificationResult> {
    this.criteriaCalls.push(criteria);
    return Promise.resolve(this.verdict);
  }
}

function setup(
  verdict: VerificationResult = { status: 'absent' },
  maxPerMinute = 30,
) {
  const prisma = {
    card: {
      findUnique: jest.fn().mockResolvedValue(CATALOG_CARD),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn(),
    },
    item: {
      upsert: jest.fn().mockResolvedValue(row()),
      findMany: jest.fn().mockResolvedValue([row()]),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      count: jest.fn().mockResolvedValue(1),
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
    },
    binderCard: { findMany: jest.fn(), updateMany: jest.fn() },
    movementEvent: { create: jest.fn().mockResolvedValue({ id: 1 }) },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((arg: unknown) =>
    typeof arg === 'function'
      ? (arg as (tx: typeof prisma) => unknown)(prisma)
      : Promise.all(arg as Promise<unknown>[]),
  );
  const verifier = new FakeVerifier(verdict);
  const limiter = new CatalogVerifyRateLimiter(
    new MemoryWindowCounter(),
    maxPerMinute,
  );
  const service = new ItemsService(prisma as never, verifier, limiter);
  return { prisma, verifier, service };
}

describe('ItemsService.add', () => {
  it('never resets scanned to false when adding a non-scanned copy', async () => {
    const { prisma, service } = setup();

    await service.add(USER_A, {
      cardId: CARD.id,
      finish: 'holo',
      quantity: 1,
      scanned: false,
    });

    expect(prisma.item.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: { quantity: { increment: 1 }, scanned: undefined },
      }),
    );
  });

  it('adds the quantity atomically for the session user, card and finish', async () => {
    const { prisma, service } = setup();

    const result = await service.add(USER_A, {
      cardId: CARD.id,
      finish: 'holo',
      quantity: 2,
      scanned: true,
    });

    expect(prisma.item.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId_cardId_finish: {
            userId: USER_A,
            cardId: CARD.id,
            finish: 'holo',
          },
        },
        create: {
          userId: USER_A,
          cardId: CARD.id,
          finish: 'holo',
          quantity: 2,
          scanned: true,
        },
        update: { quantity: { increment: 2 }, scanned: true },
      }),
    );
    expect(result.item).toMatchObject({
      id: '1',
      quantity: 3,
      duplicates: 2,
      finish: 'holo',
    });
    expect(result.item).not.toHaveProperty('doubles');
    expect(result.item.card).toMatchObject({ id: CARD.id, name: 'Eevee' });
  });

  it('answers created when the row holds exactly the quantity asked, and not created for a cumulation', async () => {
    const { prisma, service } = setup();
    const input = {
      cardId: CARD.id,
      finish: 'holo' as const,
      quantity: 2,
      scanned: false,
    };

    prisma.item.upsert.mockResolvedValueOnce(row({ quantity: 2 }));
    await expect(service.add(USER_A, input)).resolves.toMatchObject({
      created: true,
    });
    prisma.item.upsert.mockResolvedValueOnce(row({ quantity: 5 }));
    await expect(service.add(USER_A, input)).resolves.toMatchObject({
      created: false,
    });
  });

  it('does not read the row before the upsert, so two first adds cannot both look new', async () => {
    const { prisma, service } = setup();

    await service.add(USER_A, {
      cardId: CARD.id,
      finish: 'holo',
      quantity: 1,
      scanned: false,
    });

    expect(prisma.item.findUnique).not.toHaveBeenCalled();
  });

  it('answers 409 QUANTITY_OVERFLOW when the total exceeds a 32 bit integer', async () => {
    const { prisma, service } = setup();
    prisma.item.upsert.mockRejectedValue(
      Object.assign(new Error('Value out of range for the type'), {
        code: 'P2020',
      }),
    );

    const failure = await service
      .add(USER_A, {
        cardId: CARD.id,
        finish: 'holo',
        quantity: 2147483647,
        scanned: false,
      })
      .catch((error) => error);

    expect(failure).toBeInstanceOf(ConflictException);
    expect(failure.getResponse()).toMatchObject({ code: 'QUANTITY_OVERFLOW' });
  });

  it('recognises the driver SQLSTATE 22003 even without the Prisma code', async () => {
    const { prisma, service } = setup();
    prisma.item.upsert.mockRejectedValue({
      meta: { driverAdapterError: { cause: { originalCode: '22003' } } },
    });

    const failure = await service
      .add(USER_A, {
        cardId: CARD.id,
        finish: 'holo',
        quantity: 1,
        scanned: false,
      })
      .catch((error) => error);

    expect(failure).toBeInstanceOf(ConflictException);
  });

  it.each([
    [
      'a message that only says out of range',
      new Error('array index out of range'),
    ],
    ['a message that mentions 22003', new Error('see ticket 22003')],
    ['another Prisma code', Object.assign(new Error('x'), { code: 'P2002' })],
    [
      'another SQLSTATE',
      { meta: { driverAdapterError: { cause: { originalCode: '23505' } } } },
    ],
  ])('does not turn %s into QUANTITY_OVERFLOW', async (_label, error) => {
    const { prisma, service } = setup();
    prisma.item.upsert.mockRejectedValue(error);

    await expect(
      service.add(USER_A, {
        cardId: CARD.id,
        finish: 'holo',
        quantity: 1,
        scanned: false,
      }),
    ).rejects.toBe(error);
  });

  it('lets any other database failure through', async () => {
    const { prisma, service } = setup();
    const error = new Error('connection lost');
    prisma.item.upsert.mockRejectedValue(error);

    await expect(
      service.add(USER_A, {
        cardId: CARD.id,
        finish: 'holo',
        quantity: 1,
        scanned: false,
      }),
    ).rejects.toBe(error);
  });

  it('does not ask catalog-sync when the card is in the local catalog', async () => {
    const { verifier, service } = setup();

    await service.add(USER_A, {
      cardId: CARD.id,
      finish: 'normal',
      quantity: 1,
      scanned: false,
    });

    expect(verifier.calls).toEqual([]);
  });

  it('answers 404 when catalog-sync confirms the card is absent, and writes nothing', async () => {
    const { prisma, service } = setup({ status: 'absent' });
    prisma.card.findUnique.mockResolvedValue(null);

    await expect(
      service.add(USER_A, {
        cardId: 'nope-1',
        finish: 'normal',
        quantity: 1,
        scanned: false,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.item.upsert).not.toHaveBeenCalled();
  });

  it('answers 503, not 404, when the verification is unavailable', async () => {
    const { prisma, service } = setup({ status: 'unavailable' });
    prisma.card.findUnique.mockResolvedValue(null);

    await expect(
      service.add(USER_A, {
        cardId: 'nope-1',
        finish: 'normal',
        quantity: 1,
        scanned: false,
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(prisma.item.upsert).not.toHaveBeenCalled();
  });

  it('continues once catalog-sync found and stored the card', async () => {
    const { prisma, verifier, service } = setup({ status: 'found' });
    prisma.card.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...CATALOG_CARD, id: 'new-1' });

    await service.add(USER_A, {
      cardId: 'new-1',
      finish: 'normal',
      quantity: 1,
      scanned: false,
    });

    expect(verifier.calls).toEqual(['new-1']);
    expect(prisma.item.upsert).toHaveBeenCalledTimes(1);
  });

  it('answers 503 when found but the card still is not in the database', async () => {
    const { prisma, service } = setup({ status: 'found' });
    prisma.card.findUnique.mockResolvedValue(null);

    await expect(
      service.add(USER_A, {
        cardId: 'new-1',
        finish: 'normal',
        quantity: 1,
        scanned: false,
      }),
    ).rejects.toThrow(/local catalog is not up to date yet/);
  });
});

describe('ItemsService.add catalog rules', () => {
  const input = {
    cardId: CARD.id,
    finish: 'holo' as const,
    quantity: 1,
    scanned: false,
  };

  it('refuses a finish the card does not exist in (has_holo = false)', async () => {
    const { prisma, service } = setup();
    prisma.card.findUnique.mockResolvedValue({
      ...CATALOG_CARD,
      hasHolo: false,
    });

    await expect(service.add(USER_A, input)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.item.upsert).not.toHaveBeenCalled();
  });

  it('accepts any of the three finishes when the availability is unknown (null)', async () => {
    const { prisma, service } = setup();

    for (const finish of ['normal', 'holo', 'reverse'] as const) {
      await service.add(USER_A, { ...input, finish });
    }

    expect(prisma.item.upsert).toHaveBeenCalledTimes(3);
  });

  it('accepts a finish flagged available', async () => {
    const { prisma, service } = setup();
    prisma.card.findUnique.mockResolvedValue({
      ...CATALOG_CARD,
      hasHolo: true,
    });

    await service.add(USER_A, input);

    expect(prisma.item.upsert).toHaveBeenCalledTimes(1);
  });

  it('refuses a card retired from the catalog with 409', async () => {
    const { prisma, service } = setup();
    prisma.card.findUnique.mockResolvedValue({
      ...CATALOG_CARD,
      status: 'retired',
    });

    await expect(service.add(USER_A, input)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.item.upsert).not.toHaveBeenCalled();
  });

  it('accepts the local card of the same user', async () => {
    const { prisma, service } = setup();
    prisma.card.findUnique.mockResolvedValue({
      ...CATALOG_CARD,
      ownerId: USER_A,
    });

    await service.add(USER_A, input);

    expect(prisma.item.upsert).toHaveBeenCalledTimes(1);
  });

  it('answers 404 for the local card of another user, without asking catalog-sync', async () => {
    const { prisma, verifier, service } = setup();
    prisma.card.findUnique.mockResolvedValue({
      ...CATALOG_CARD,
      ownerId: USER_B,
    });

    await expect(service.add(USER_A, input)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(verifier.calls).toEqual([]);
    expect(prisma.item.upsert).not.toHaveBeenCalled();
  });
});

describe('ItemsService.list', () => {
  it('only reads the rows of the session user, then loads the page with the card and its set', async () => {
    const { prisma, service } = setup();

    await service.list(USER_B, baseFilters);

    expect(prisma.item.findMany).toHaveBeenCalledTimes(2);
    expect(prisma.item.findMany.mock.calls[0][0].where).toEqual({
      userId: USER_B,
    });
    expect(prisma.item.findMany.mock.calls[1][0]).toEqual({
      where: { id: { in: [1] }, userId: USER_B },
      include: {
        card: { include: { set: { select: { name: true, total: true } } } },
      },
      omit: { imageScanned: true },
    });
  });

  it('combines every filter in one query', async () => {
    const { prisma, service } = setup();

    await service.list(USER_A, {
      ...baseFilters,
      name: 'eev',
      setId: 'swsh3',
      supertype: 'Pokémon',
      rarity: 'Rare',
      cardId: 'swsh3-136',
      finish: 'holo',
      quantity: 3,
      minQuantity: 2,
    });

    expect(prisma.item.findMany.mock.calls[0][0].where).toEqual({
      userId: USER_A,
      cardId: 'swsh3-136',
      finish: 'holo',
      quantity: { equals: 3, gte: 2 },
      card: {
        name: { contains: 'eev', mode: 'insensitive' },
        setId: { equals: 'swsh3', mode: 'insensitive' },
        supertype: { equals: 'Pokémon', mode: 'insensitive' },
        rarity: { equals: 'Rare', mode: 'insensitive' },
      },
    });
  });

  it('keeps only doubles when doublesOnly is set (quantity of 2 or more)', async () => {
    const { prisma, service } = setup();

    await service.list(USER_A, { ...baseFilters, doublesOnly: true });
    await service.list(USER_A, {
      ...baseFilters,
      doublesOnly: true,
      minQuantity: 5,
    });

    const wheres = prisma.item.findMany.mock.calls
      .filter(([args]) => args.select)
      .map(([args]) => args.where.quantity);
    expect(wheres).toEqual([{ gte: 2 }, { gte: 5 }]);
  });

  it('filters by collection number, national Pokédex number and secret cards', async () => {
    const { prisma, service } = setup();

    await service.list(USER_A, {
      ...baseFilters,
      number: '136',
      nationalPokedexNumber: 133,
      secret: true,
    });

    expect(prisma.item.findMany.mock.calls[0][0].where.card).toEqual({
      collectionNumber: { equals: '136', mode: 'insensitive' },
      pokedexNumbers: { has: 133 },
      isSecret: true,
    });
  });

  it('keeps unknown (null) cards in the non secret list', async () => {
    const { prisma, service } = setup();

    await service.list(USER_A, { ...baseFilters, secret: false });

    expect(prisma.item.findMany.mock.calls[0][0].where.card).toEqual({
      OR: [{ isSecret: false }, { isSecret: null }],
    });
  });

  it('finds the personal cards with setId=personal', async () => {
    const { prisma, service } = setup();

    await service.list(USER_A, { ...baseFilters, setId: 'personal' });

    expect(prisma.item.findMany.mock.calls[0][0].where.card).toEqual({
      setId: null,
    });
  });

  it('answers the Android page shape: items, page, pageSize, total', async () => {
    const { service } = setup();

    const result = await service.list(USER_A, baseFilters);

    expect(Object.keys(result).sort()).toEqual([
      'items',
      'page',
      'pageSize',
      'total',
    ]);
    expect(result.items[0]).toEqual({
      id: '1',
      card: expect.objectContaining({
        id: 'swsh3-136',
        setName: 'Darkness Ablaze',
        printedTotal: null,
        number: '136',
        nationalPokedexNumbers: [133],
        availableFinishes: ['normal', 'holo', 'reverse'],
        isLocal: false,
      }),
      finish: 'holo',
      quantity: 3,
      duplicates: 2,
      photoUrl: null,
      scanned: false,
      cover: false,
    });
  });

  it('paginates the sorted possessions and reports the total of all of them', async () => {
    const { prisma, service } = setup();
    const all = Array.from({ length: 45 }, (_, index) =>
      row({
        id: index + 1,
        cardId: `card-${String(index).padStart(2, '0')}`,
        card: {
          ...CARD,
          id: `card-${String(index).padStart(2, '0')}`,
          name: `Card ${String(index).padStart(2, '0')}`,
        },
      }),
    );
    prisma.item.findMany.mockImplementation((args: { select?: unknown }) =>
      Promise.resolve(args.select ? all : all.slice(20, 30)),
    );

    const result = await service.list(USER_A, {
      ...baseFilters,
      page: 3,
      pageSize: 10,
    });

    expect(prisma.item.findMany.mock.calls[1][0].where.id.in).toEqual(
      all.slice(20, 30).map((entry) => entry.id),
    );
    expect(result).toMatchObject({ page: 3, pageSize: 10, total: 45 });
    expect(result.items.map((item) => item.id)).toEqual(
      all.slice(20, 30).map((entry) => String(entry.id)),
    );
  });

  it('does not load a page beyond the results', async () => {
    const { prisma, service } = setup();

    const result = await service.list(USER_A, { ...baseFilters, page: 9 });

    expect(result).toMatchObject({ items: [], page: 9, total: 1 });
    expect(prisma.item.findMany).toHaveBeenCalledTimes(1);
  });

  it('computes duplicates per card and finish: max(quantity - 1, 0)', async () => {
    const { prisma, service } = setup();
    prisma.item.findMany.mockResolvedValue([
      row({ id: 1, finish: 'normal', quantity: 1 }),
      row({ id: 2, finish: 'holo', quantity: 2 }),
    ]);

    const result = await service.list(USER_A, baseFilters);

    expect(result.items.map((item) => item.duplicates)).toEqual([0, 1]);
    expect(result.items[0]).not.toHaveProperty('doubles');
  });

  it('returns the items in the order of the requested sort', async () => {
    const { prisma, service } = setup();
    const few = row({
      id: 1,
      cardId: 'few',
      quantity: 1,
      card: { ...CARD, id: 'few', name: 'Few' },
    });
    const many = row({
      id: 2,
      cardId: 'many',
      quantity: 9,
      card: { ...CARD, id: 'many', name: 'Many' },
    });
    prisma.item.findMany.mockImplementation(
      (args: { select?: unknown; where: { id?: { in: number[] } } }) =>
        Promise.resolve(args.select ? [few, many] : [few, many]),
    );

    const mostFirst = await service.list(USER_A, {
      ...baseFilters,
      sort: 'quantity',
    });
    const fewestFirst = await service.list(USER_A, {
      ...baseFilters,
      sort: 'quantity_asc',
    });

    expect(mostFirst.items.map((item) => item.id)).toEqual(['2', '1']);
    expect(fewestFirst.items.map((item) => item.id)).toEqual(['1', '2']);
  });
});

describe('ItemsService.update', () => {
  it('answers 404 for an item of another user, without any write', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(null);

    await expect(
      service.update(USER_B, 1, { quantity: 4 }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.item.findFirst).toHaveBeenCalledWith({
      where: { id: 1, userId: USER_B },
    });
    expect(prisma.item.update).not.toHaveBeenCalled();
  });

  it('never resets scanned to false', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(row({ scanned: true }));
    prisma.item.update.mockResolvedValue(row({ scanned: true, quantity: 7 }));

    await service.update(USER_A, 1, { quantity: 7, scanned: false });

    expect(prisma.item.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { quantity: 7, scanned: true } }),
    );
  });

  it('sets scanned to true when asked', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(row({ scanned: false }));
    prisma.item.update.mockResolvedValue(row({ scanned: true }));

    await service.update(USER_A, 1, { scanned: true });

    expect(prisma.item.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { quantity: 3, scanned: true } }),
    );
  });

  it('changes the quantity in place', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(row());
    prisma.item.update.mockResolvedValue(row({ quantity: 7 }));

    const result = await service.update(USER_A, 1, { quantity: 7 });

    expect(prisma.item.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 1 },
        data: { quantity: 7, scanned: false },
      }),
    );
    expect(result.quantity).toBe(7);
  });

  it('refuses to change to a finish the card does not exist in', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(row({ finish: 'normal' }));
    prisma.card.findUnique.mockResolvedValue({
      ...CATALOG_CARD,
      hasReverse: false,
    });

    await expect(
      service.update(USER_A, 1, { finish: 'reverse' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.item.update).not.toHaveBeenCalled();
  });

  it('changes the finish in place when the target finish does not exist yet', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(row());
    prisma.item.findUnique.mockResolvedValue(null);
    prisma.item.update.mockResolvedValue(row({ finish: 'reverse' }));

    await service.update(USER_A, 1, { finish: 'reverse' });

    expect(prisma.item.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { finish: 'reverse', quantity: 3, scanned: false },
      }),
    );
    expect(prisma.item.delete).not.toHaveBeenCalled();
  });

  it('merges into the existing finish and loses no quantity (RM-INV-08)', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(
      row({ id: 1, finish: 'normal', quantity: 3 }),
    );
    prisma.item.findUnique.mockResolvedValue(
      row({ id: 2, finish: 'holo', quantity: 2 }),
    );
    prisma.binderCard.findMany
      .mockResolvedValueOnce([
        { id: 10, binderId: 100 },
        { id: 11, binderId: 101 },
      ])
      .mockResolvedValueOnce([{ binderId: 101 }]);
    prisma.item.update.mockResolvedValue(
      row({ id: 2, finish: 'holo', quantity: 5 }),
    );

    const result = await service.update(USER_A, 1, { finish: 'holo' });

    expect(prisma.binderCard.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [10] } },
      data: { itemId: 2 },
    });
    expect(prisma.item.delete).toHaveBeenCalledWith({ where: { id: 1 } });
    expect(prisma.item.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 2 },
        data: { quantity: { increment: 3 }, scanned: false },
      }),
    );
    expect(result.quantity).toBe(5);
  });
});

describe('ItemsService.update merge keeps scanned', () => {
  async function mergeWith(source: boolean, target: boolean) {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(
      row({ id: 1, finish: 'normal', quantity: 1, scanned: source }),
    );
    prisma.item.findUnique.mockResolvedValue(
      row({ id: 2, finish: 'holo', quantity: 1, scanned: target }),
    );
    prisma.binderCard.findMany.mockResolvedValue([]);
    prisma.item.update.mockResolvedValue(row({ id: 2 }));
    await service.update(USER_A, 1, { finish: 'holo' });
    return prisma.item.update.mock.calls[0][0].data.scanned;
  }

  it('keeps scanned true when only the target was scanned', async () => {
    await expect(mergeWith(false, true)).resolves.toBe(true);
  });

  it('becomes scanned when only the source was scanned', async () => {
    await expect(mergeWith(true, false)).resolves.toBe(true);
  });

  it('stays false when neither was scanned', async () => {
    await expect(mergeWith(false, false)).resolves.toBe(false);
  });
});

describe('ItemsService.update merge keeps photos', () => {
  it('moves the source photo to a target without one', async () => {
    const { prisma, service } = setup();
    const image = new Uint8Array([1, 2, 3]);
    prisma.item.findFirst.mockResolvedValue(row({ imageScanned: image }));
    prisma.item.findUnique.mockResolvedValue(
      row({ id: 2, imageScanned: null }),
    );
    prisma.binderCard.findMany.mockResolvedValue([]);
    prisma.item.update.mockResolvedValue(row({ id: 2 }));

    await service.update(USER_A, 1, { finish: 'normal' });

    expect(prisma.item.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ imageScanned: image }),
      }),
    );
  });

  it('keeps the photo when a finish change also replaces the source quantity', async () => {
    const { prisma, service } = setup();
    const image = new Uint8Array([1, 2, 3]);
    prisma.item.findFirst.mockResolvedValue(row({ imageScanned: image }));
    prisma.item.findUnique.mockResolvedValue(
      row({ id: 2, imageScanned: null }),
    );
    prisma.binderCard.findMany.mockResolvedValue([]);
    prisma.item.update.mockResolvedValue(row({ id: 2 }));

    await service.update(USER_A, 1, { finish: 'normal', quantity: 5 });

    expect(prisma.item.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          imageScanned: image,
          quantity: { increment: 5 },
        }),
      }),
    );
  });

  it('leaves the target photo untouched when the source has none', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(row({ imageScanned: null }));
    prisma.item.findUnique.mockResolvedValue(
      row({ id: 2, imageScanned: new Uint8Array([3]) }),
    );
    prisma.binderCard.findMany.mockResolvedValue([]);
    prisma.item.update.mockResolvedValue(row({ id: 2 }));

    await service.update(USER_A, 1, { finish: 'normal' });

    expect(prisma.item.update.mock.calls[0][0].data).not.toHaveProperty(
      'imageScanned',
    );
  });

  it('refuses to merge two photos without changing either item', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(
      row({ imageScanned: new Uint8Array([1]) }),
    );
    prisma.item.findUnique.mockResolvedValue(
      row({ id: 2, imageScanned: new Uint8Array([2]) }),
    );

    await expect(
      service.update(USER_A, 1, { finish: 'normal' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.item.delete).not.toHaveBeenCalled();
    expect(prisma.item.update).not.toHaveBeenCalled();
  });
});

describe('ItemsService.update finish and quantity together', () => {
  it('replaces the quantity of the source, then merges: 2 holo + 4 reverse, input 3 reverse -> 7 reverse', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(
      row({ id: 1, finish: 'holo', quantity: 2 }),
    );
    prisma.item.findUnique.mockResolvedValue(
      row({ id: 2, finish: 'reverse', quantity: 4 }),
    );
    prisma.binderCard.findMany.mockResolvedValue([]);
    prisma.item.update.mockResolvedValue(
      row({ id: 2, finish: 'reverse', quantity: 7 }),
    );

    const result = await service.update(USER_A, 1, {
      finish: 'reverse',
      quantity: 3,
    });

    expect(prisma.item.delete).toHaveBeenCalledWith({ where: { id: 1 } });
    expect(prisma.item.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 2 },
        data: { quantity: { increment: 3 }, scanned: false },
      }),
    );
    expect(result).toMatchObject({ id: '2', finish: 'reverse', quantity: 7 });
  });

  it('without a quantity, the merge keeps the whole quantity of the source', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(
      row({ id: 1, finish: 'holo', quantity: 2 }),
    );
    prisma.item.findUnique.mockResolvedValue(
      row({ id: 2, finish: 'reverse', quantity: 4 }),
    );
    prisma.binderCard.findMany.mockResolvedValue([]);
    prisma.item.update.mockResolvedValue(row({ id: 2, quantity: 6 }));

    await service.update(USER_A, 1, { finish: 'reverse' });

    expect(prisma.item.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { quantity: { increment: 2 }, scanned: false },
      }),
    );
  });

  it('answers 409 QUANTITY_OVERFLOW when the merged total exceeds a 32 bit integer, and writes nothing', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(
      row({ id: 1, finish: 'holo', quantity: 2 }),
    );
    prisma.item.findUnique.mockResolvedValue(
      row({ id: 2, finish: 'reverse', quantity: 2147483647 }),
    );

    const failure = await service
      .update(USER_A, 1, { finish: 'reverse', quantity: 1 })
      .catch((error) => error);

    expect(failure).toBeInstanceOf(ConflictException);
    expect(failure.getResponse()).toMatchObject({ code: 'QUANTITY_OVERFLOW' });
    expect(prisma.item.update).not.toHaveBeenCalled();
    expect(prisma.item.delete).not.toHaveBeenCalled();
    expect(prisma.binderCard.updateMany).not.toHaveBeenCalled();
  });

  it('still accepts finish + quantity when the target finish does not exist yet', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(
      row({ id: 1, finish: 'normal', quantity: 5 }),
    );
    prisma.item.findUnique.mockResolvedValue(null);
    prisma.item.update.mockResolvedValue(
      row({ id: 1, finish: 'holo', quantity: 3 }),
    );

    const result = await service.update(USER_A, 1, {
      finish: 'holo',
      quantity: 3,
    });

    expect(prisma.item.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { finish: 'holo', quantity: 3, scanned: false },
      }),
    );
    expect(result.quantity).toBe(3);
  });
});

describe('ItemsService.remove', () => {
  it('removes the item of the session user and answers its id (contract Android)', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(row());
    prisma.item.deleteMany.mockResolvedValue({ count: 1 });

    await expect(service.remove(USER_A, 1)).resolves.toEqual({ id: '1' });
    expect(prisma.item.findFirst).toHaveBeenCalledWith({
      where: { id: 1, userId: USER_A },
    });
    expect(prisma.item.deleteMany).toHaveBeenCalledWith({
      where: { id: 1, userId: USER_A },
    });
  });

  it('runs in a serializable transaction, so the removed quantity cannot be stale', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(row({ quantity: 4 }));
    prisma.item.deleteMany.mockResolvedValue({ count: 1 });

    await service.remove(USER_A, 1);

    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'Serializable',
    });
  });

  it('answers 404 and records nothing when a concurrent removal got there first', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(row());
    prisma.item.deleteMany.mockResolvedValue({ count: 0 });

    const failure = await service.remove(USER_A, 1).catch((error) => error);

    expect(failure).toBeInstanceOf(NotFoundException);
    expect(prisma.movementEvent.create).not.toHaveBeenCalled();
  });

  it('answers 404 and removes nothing for an item of another user', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(null);

    const failure = await service.remove(USER_B, 1).catch((error) => error);

    expect(failure).toBeInstanceOf(NotFoundException);
    expect(failure.getResponse()).toMatchObject({ code: 'ITEM_NOT_FOUND' });
    expect(prisma.item.deleteMany).not.toHaveBeenCalled();
    expect(prisma.movementEvent.create).not.toHaveBeenCalled();
  });
});

// RM-HIS-01 / RM-HIS-03 : chaque acquisition, retrait ou correction valide ecrit UN
// evenement, dans la MEME transaction que la mutation ; une operation refusee n'en ecrit aucun.
describe('ItemsService history events (docs/api/history.md)', () => {
  it('records an acquisition with the quantity added, in the transaction of the add', async () => {
    const { prisma, service } = setup();

    await service.add(USER_A, {
      cardId: CARD.id,
      finish: 'holo',
      quantity: 2,
      scanned: false,
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.movementEvent.create).toHaveBeenCalledTimes(1);
    expect(prisma.movementEvent.create).toHaveBeenCalledWith({
      data: {
        userId: USER_A,
        type: 'acquisition',
        cardId: CARD.id,
        finish: 'holo',
        quantityDelta: 2,
        scanned: false,
      },
    });
  });

  // P2A26E1-201 : le mode d'ajout est porte par l'acquisition, pas seulement par la possession.
  it('records scanned: true on the acquisition of a scanned add', async () => {
    const { prisma, service } = setup();

    await service.add(USER_A, {
      cardId: CARD.id,
      finish: 'holo',
      quantity: 1,
      scanned: true,
    });

    expect(prisma.movementEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ type: 'acquisition', scanned: true }),
    });
  });

  it('records scanned: false on a manual add cumulated on a scanned possession, which stays scanned', async () => {
    const { prisma, service } = setup();
    prisma.item.upsert.mockResolvedValue(row({ quantity: 3, scanned: true }));

    const result = await service.add(USER_A, {
      cardId: CARD.id,
      finish: 'holo',
      quantity: 2,
      scanned: false,
    });

    expect(prisma.movementEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: 'acquisition',
        quantityDelta: 2,
        scanned: false,
      }),
    });
    expect(prisma.item.upsert.mock.calls[0][0].update.scanned).toBeUndefined();
    expect(result.item.scanned).toBe(true);
  });

  it('writes no event when the add is refused (card absent from the catalog)', async () => {
    const { prisma, service } = setup({ status: 'absent' });
    prisma.card.findUnique.mockResolvedValue(null);

    await service
      .add(USER_A, {
        cardId: 'zzz-1',
        finish: 'holo',
        quantity: 1,
        scanned: false,
      })
      .catch(() => undefined);

    expect(prisma.movementEvent.create).not.toHaveBeenCalled();
  });

  it('does not answer success when the event cannot be written (the add is rolled back with it)', async () => {
    const { prisma, service } = setup();
    prisma.movementEvent.create.mockRejectedValue(new Error('history down'));

    await expect(
      service.add(USER_A, {
        cardId: CARD.id,
        finish: 'holo',
        quantity: 1,
        scanned: false,
      }),
    ).rejects.toThrow('history down');
  });

  it('records an acquisition for a local card, new or already owned', async () => {
    const { prisma, service } = setup();
    prisma.card.findFirst.mockResolvedValue({ id: 'local-1' });
    prisma.item.upsert.mockResolvedValue(row({ cardId: 'local-1' }));

    await service.addLocal(USER_A, {
      name: 'Ma carte',
      number: '1',
      setId: undefined,
      finish: 'normal',
      quantity: 3,
      scanned: false,
    } as never);

    expect(prisma.movementEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: USER_A,
        type: 'acquisition',
        cardId: 'local-1',
        finish: 'normal',
        quantityDelta: 3,
        scanned: false,
      }),
    });
  });

  it('records a correction with the signed change when only the quantity changes', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(row({ quantity: 3 }));
    prisma.item.update.mockResolvedValue(row({ quantity: 7 }));

    await service.update(USER_A, 1, { quantity: 7 });

    expect(prisma.movementEvent.create).toHaveBeenCalledWith({
      data: {
        userId: USER_A,
        type: 'correction',
        cardId: CARD.id,
        finish: 'holo',
        quantityDelta: 4,
      },
    });
  });

  it('reads the possession only once, whatever the update', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(row({ quantity: 3 }));
    prisma.item.update.mockResolvedValue(row({ quantity: 7 }));

    await service.update(USER_A, 1, { quantity: 7 });

    expect(prisma.item.findFirst).toHaveBeenCalledTimes(1);
  });

  it('records a negative correction when the quantity goes down', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(row({ quantity: 3 }));
    prisma.item.update.mockResolvedValue(row({ quantity: 1 }));

    await service.update(USER_A, 1, { quantity: 1 });

    expect(prisma.movementEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ type: 'correction', quantityDelta: -2 }),
    });
  });

  it('records nothing when the update changes neither quantity nor finish (scanned only)', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(row({ quantity: 3 }));
    prisma.item.update.mockResolvedValue(row({ quantity: 3, scanned: true }));

    await service.update(USER_A, 1, { scanned: true });

    expect(prisma.movementEvent.create).not.toHaveBeenCalled();
  });

  it('records a finish correction with previousFinish and the quantity moved (positive)', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(
      row({ finish: 'normal', quantity: 3 }),
    );
    prisma.card.findUnique.mockResolvedValue(CATALOG_CARD);
    prisma.item.findUnique.mockResolvedValue(null);
    prisma.item.update.mockResolvedValue(
      row({ finish: 'reverse', quantity: 3 }),
    );

    await service.update(USER_A, 1, { finish: 'reverse' });

    expect(prisma.movementEvent.create).toHaveBeenCalledWith({
      data: {
        userId: USER_A,
        type: 'correction',
        cardId: CARD.id,
        finish: 'reverse',
        previousFinish: 'normal',
        quantityDelta: 3,
      },
    });
  });

  it('records a merge as a finish correction carrying the quantity typed (3 reverse)', async () => {
    const { prisma, service } = setup();
    const source = row({ id: 1, finish: 'holo', quantity: 2 });
    const target = row({ id: 2, finish: 'reverse', quantity: 4 });
    prisma.item.findFirst.mockResolvedValue(source);
    prisma.card.findUnique.mockResolvedValue(CATALOG_CARD);
    prisma.item.findUnique.mockResolvedValue(target);
    prisma.binderCard.findMany.mockResolvedValue([]);
    prisma.item.delete.mockResolvedValue(source);
    prisma.item.update.mockResolvedValue(
      row({ id: 2, finish: 'reverse', quantity: 7 }),
    );

    await service.update(USER_A, 1, { finish: 'reverse', quantity: 3 });

    expect(prisma.movementEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: 'correction',
        finish: 'reverse',
        previousFinish: 'holo',
        quantityDelta: 3,
      }),
    });
  });

  it('writes no event for an update of an item of another user', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(null);

    await service.update(USER_B, 1, { quantity: 2 }).catch(() => undefined);

    expect(prisma.movementEvent.create).not.toHaveBeenCalled();
  });

  it('records a removal with the negative quantity that left the collection', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(row({ quantity: 4 }));
    prisma.item.deleteMany.mockResolvedValue({ count: 1 });

    await service.remove(USER_A, 1);

    expect(prisma.movementEvent.create).toHaveBeenCalledWith({
      data: {
        userId: USER_A,
        type: 'removal',
        cardId: CARD.id,
        finish: 'holo',
        quantityDelta: -4,
      },
    });
  });
});

describe('ItemsService.addLocal (RM-CAT-12)', () => {
  const input = {
    name: 'Ma carte maison',
    number: '7',
    setId: 'swsh3',
    finish: 'normal' as const,
    quantity: 2,
    scanned: false,
  };

  it('creates a card owned by the user after catalog-sync confirms it is absent', async () => {
    const { prisma, verifier, service } = setup({ status: 'absent' });
    prisma.card.create.mockResolvedValue({ id: 'local-1' });
    prisma.item.upsert.mockResolvedValue(
      row({ cardId: 'local-1', quantity: 2 }),
    );

    const result = await service.addLocal(USER_A, input);

    expect(verifier.criteriaCalls).toEqual([
      { setId: 'swsh3', name: 'Ma carte maison', number: '7' },
    ]);
    const created = prisma.card.create.mock.calls[0][0].data;
    expect(created).toMatchObject({
      ownerId: USER_A,
      name: 'Ma carte maison',
      collectionNumber: '7',
    });
    expect(created.id).toMatch(/^local-/);
    expect(created.setId).toBeUndefined();
    expect(created.providerId).toBeUndefined();
    expect(prisma.item.upsert.mock.calls[0][0].create).toMatchObject({
      userId: USER_A,
      cardId: created.id,
      quantity: 2,
    });
    expect(result.quantity).toBe(2);
  });

  it('creates the card and the possession in one transaction', async () => {
    const { prisma, service } = setup({ status: 'absent' });
    prisma.card.create.mockResolvedValue({ id: 'local-1' });
    prisma.item.upsert.mockResolvedValue(row());

    await service.addLocal(USER_A, input);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('answers 409 when the card exists in the catalog and creates nothing', async () => {
    const { prisma, service } = setup({ status: 'found' });

    await expect(service.addLocal(USER_A, input)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.card.create).not.toHaveBeenCalled();
  });

  it('answers 503 when the verification is unavailable and creates nothing', async () => {
    const { prisma, service } = setup({ status: 'unavailable' });

    await expect(service.addLocal(USER_A, input)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(prisma.card.create).not.toHaveBeenCalled();
  });

  it('looks up the user local card without SQL wildcards', async () => {
    const { prisma, service } = setup({ status: 'absent' });
    prisma.card.create.mockResolvedValue({ id: 'local-1' });
    prisma.item.upsert.mockResolvedValue(row());

    await service.addLocal(USER_A, { ...input, name: 'M_%' });

    expect(prisma.card.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          name: { equals: 'M\\_\\%', mode: 'insensitive' },
        }),
      }),
    );
  });

  it('reuses the local card the user already created, without asking again', async () => {
    const { prisma, verifier, service } = setup({ status: 'absent' });
    prisma.card.findFirst.mockResolvedValue({ id: 'local-9' });
    prisma.item.upsert.mockResolvedValue(row({ cardId: 'local-9' }));

    await service.addLocal(USER_A, input);

    expect(prisma.card.findFirst).toHaveBeenCalledWith({
      where: {
        ownerId: USER_A,
        name: { equals: 'Ma carte maison', mode: 'insensitive' },
        collectionNumber: '7',
      },
      select: { id: true },
    });
    expect(verifier.criteriaCalls).toEqual([]);
    expect(prisma.card.create).not.toHaveBeenCalled();
    expect(prisma.item.upsert.mock.calls[0][0].create.cardId).toBe('local-9');
  });

  it('reuses a card created by a concurrent request instead of creating a twin', async () => {
    const { prisma, service } = setup({ status: 'absent' });
    prisma.card.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'local-9' });
    prisma.item.upsert.mockResolvedValue(row({ cardId: 'local-9' }));

    await service.addLocal(USER_A, input);

    expect(prisma.card.findFirst).toHaveBeenCalledTimes(2);
    expect(prisma.card.create).not.toHaveBeenCalled();
    expect(prisma.item.upsert.mock.calls[0][0].create.cardId).toBe('local-9');
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'Serializable',
    });
  });
});

describe('ItemsService.setCover', () => {
  it('updates only the selected card of the session account', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue({ cardId: CARD.id });
    prisma.item.update.mockResolvedValue(row({ cover: true }));

    await expect(service.setCover(USER_A, 1)).resolves.toMatchObject({
      id: '1',
      cover: true,
    });
    expect(prisma.item.findFirst).toHaveBeenCalledWith({
      where: { id: 1, userId: USER_A },
      select: { cardId: true },
    });
    expect(prisma.item.updateMany).toHaveBeenCalledWith({
      where: { userId: USER_A, cardId: CARD.id, id: { not: 1 }, cover: true },
      data: { cover: false },
    });
    expect(prisma.item.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 1, userId: USER_A },
        data: { cover: true },
      }),
    );
  });

  it('refuses a missing or foreign possession without updating any rows', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(null);

    await expect(service.setCover(USER_A, 1)).rejects.toMatchObject({
      response: { code: 'ITEM_NOT_FOUND' },
    });
    expect(prisma.item.updateMany).not.toHaveBeenCalled();
    expect(prisma.item.update).not.toHaveBeenCalled();
  });
});

describe('ItemsService photos', () => {
  const image = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1]);
  const photoDate = new Date('2026-11-19T12:00:00.000Z');

  it('stamps the photo date on upload and returns the whole possession', async () => {
    const { prisma, service } = setup();
    prisma.item.updateMany.mockResolvedValue({ count: 1 });
    prisma.item.findFirst.mockResolvedValue(row({ photoUpdatedAt: photoDate }));

    const view = await service.updatePhoto(USER_A, 1, image);

    expect(prisma.item.updateMany).toHaveBeenCalledWith({
      where: { id: 1, userId: USER_A },
      data: { imageScanned: image, photoUpdatedAt: expect.any(Date) },
    });
    expect(view).toMatchObject({ id: '1', quantity: 3, finish: 'holo' });
  });

  it('answers ITEM_NOT_FOUND when the possession belongs to someone else', async () => {
    const { prisma, service } = setup();
    prisma.item.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.updatePhoto(USER_B, 1, image)).rejects.toMatchObject({
      response: { code: 'ITEM_NOT_FOUND' },
    });
    await expect(service.removePhoto(USER_B, 1)).rejects.toMatchObject({
      response: { code: 'ITEM_NOT_FOUND' },
    });
    expect(prisma.item.findFirst).not.toHaveBeenCalled();
  });

  it('clears the photo and its date on removal and returns the possession', async () => {
    const { prisma, service } = setup();
    prisma.item.updateMany.mockResolvedValue({ count: 1 });
    prisma.item.findFirst.mockResolvedValue(row({ photoUpdatedAt: null }));

    const view = await service.removePhoto(USER_A, 1);

    expect(prisma.item.updateMany).toHaveBeenCalledWith({
      where: { id: 1, userId: USER_A },
      data: { imageScanned: null, photoUpdatedAt: null },
    });
    expect(view).toMatchObject({ id: '1', photoUrl: null });
  });

  it('returns a relative photoUrl even without CORE_PUBLIC_URL', async () => {
    const saved = process.env.CORE_PUBLIC_URL;
    delete process.env.CORE_PUBLIC_URL;
    try {
      const { prisma, service } = setup();
      prisma.item.updateMany.mockResolvedValue({ count: 1 });
      prisma.item.findFirst.mockResolvedValue(
        row({ photoUpdatedAt: photoDate }),
      );

      const view = await service.updatePhoto(USER_A, 1, image);

      expect(view.photoUrl).toBe(
        `collection/items/1/photo?v=${photoDate.getTime()}`,
      );
    } finally {
      if (saved !== undefined) process.env.CORE_PUBLIC_URL = saved;
    }
  });
});

describe('ItemsService verification limit (P2A26E1-210)', () => {
  const unknownCard = (cardId: string) => ({
    cardId,
    finish: 'normal' as const,
    quantity: 1,
    scanned: false,
  });
  const local = {
    name: 'Ma carte maison',
    number: '7',
    setId: 'swsh3',
    finish: 'normal' as const,
    quantity: 1,
    scanned: false,
  };

  it('add: the 31st verification of an account answers 429 and catalog-sync is not asked', async () => {
    const { prisma, verifier, service } = setup({ status: 'absent' });
    prisma.card.findUnique.mockResolvedValue(null);

    for (let i = 0; i < 30; i += 1) {
      await expect(
        service.add(USER_A, unknownCard(`nope-${i}`)),
      ).rejects.toBeInstanceOf(NotFoundException);
    }
    await expect(
      service.add(USER_A, unknownCard('nope-31')),
    ).rejects.toBeInstanceOf(TooManyRequestsException);

    expect(verifier.calls).toHaveLength(30);
    expect(prisma.item.upsert).not.toHaveBeenCalled();
  });

  it('add: a card already in the database uses none of the limit, even after 100 adds', async () => {
    const { verifier, service } = setup({ status: 'absent' }, 3);

    for (let i = 0; i < 100; i += 1) {
      await service.add(USER_A, unknownCard(CARD.id));
    }

    expect(verifier.calls).toEqual([]);
  });

  it('add: after 100 known cards the full limit is still there', async () => {
    const { prisma, verifier, service } = setup({ status: 'absent' }, 3);
    for (let i = 0; i < 100; i += 1) {
      await service.add(USER_A, unknownCard(CARD.id));
    }
    prisma.card.findUnique.mockResolvedValue(null);

    for (let i = 0; i < 3; i += 1) {
      await expect(
        service.add(USER_A, unknownCard(`nope-${i}`)),
      ).rejects.toBeInstanceOf(NotFoundException);
    }
    await expect(
      service.add(USER_A, unknownCard('nope-4')),
    ).rejects.toBeInstanceOf(TooManyRequestsException);
    expect(verifier.calls).toHaveLength(3);
  });

  it('add: one account over the limit does not block another account', async () => {
    const { prisma, service } = setup({ status: 'absent' }, 1);
    prisma.card.findUnique.mockResolvedValue(null);
    await service.add(USER_A, unknownCard('a-1')).catch(() => undefined);
    await expect(
      service.add(USER_A, unknownCard('a-2')),
    ).rejects.toBeInstanceOf(TooManyRequestsException);

    await expect(
      service.add(USER_B, unknownCard('b-1')),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('addLocal: the 31st verification answers 429 and catalog-sync is not asked', async () => {
    const { prisma, verifier, service } = setup({ status: 'found' });
    prisma.card.findFirst.mockResolvedValue(null);

    for (let i = 0; i < 30; i += 1) {
      await expect(
        service.addLocal(USER_A, { ...local, number: String(i) }),
      ).rejects.toBeInstanceOf(ConflictException);
    }
    await expect(
      service.addLocal(USER_A, { ...local, number: '31' }),
    ).rejects.toBeInstanceOf(TooManyRequestsException);

    expect(verifier.criteriaCalls).toHaveLength(30);
    expect(prisma.card.create).not.toHaveBeenCalled();
  });

  it('addLocal: reusing a local card the account already has uses none of the limit', async () => {
    const { prisma, verifier, service } = setup({ status: 'absent' }, 1);
    prisma.card.findFirst.mockResolvedValue({ id: 'local-9' });
    prisma.item.upsert.mockResolvedValue(row({ cardId: 'local-9' }));

    for (let i = 0; i < 100; i += 1) await service.addLocal(USER_A, local);

    expect(verifier.criteriaCalls).toEqual([]);
  });

  it('add and addLocal share the same count of the account', async () => {
    const { prisma, service } = setup({ status: 'absent' }, 2);
    prisma.card.findUnique.mockResolvedValue(null);
    prisma.card.findFirst.mockResolvedValue(null);
    prisma.card.create.mockResolvedValue({ id: 'local-1' });
    prisma.item.upsert.mockResolvedValue(row({ cardId: 'local-1' }));

    await service.add(USER_A, unknownCard('nope-1')).catch(() => undefined);
    await service.addLocal(USER_A, local);

    await expect(
      service.add(USER_A, unknownCard('nope-2')),
    ).rejects.toBeInstanceOf(TooManyRequestsException);
  });
});
