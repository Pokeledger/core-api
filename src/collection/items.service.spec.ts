import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { CatalogVerifier } from './catalog-verifier';
import type { VerificationResult } from './catalog-verifier';
import { ItemsService } from './items.service';
import type { ItemFilters } from './item-input.pipes';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const CARD = { id: 'swsh3-136', name: 'Eevee', setId: 'swsh3' };

const baseFilters: ItemFilters = {
  sort: 'set',
  order: 'asc',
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
}

function setup(verdict: VerificationResult = { status: 'absent' }) {
  const prisma = {
    card: { findUnique: jest.fn().mockResolvedValue({ id: CARD.id }) },
    item: {
      upsert: jest.fn().mockResolvedValue(row()),
      findMany: jest.fn().mockResolvedValue([row()]),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      count: jest.fn().mockResolvedValue(1),
      update: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
    },
    binderCard: { findMany: jest.fn(), updateMany: jest.fn() },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((arg: unknown) =>
    typeof arg === 'function'
      ? (arg as (tx: typeof prisma) => unknown)(prisma)
      : Promise.all(arg as Promise<unknown>[]),
  );
  const verifier = new FakeVerifier(verdict);
  const service = new ItemsService(prisma as never, verifier);
  return { prisma, verifier, service };
}

describe('ItemsService.add', () => {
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
    expect(result).toMatchObject({ quantity: 3, doubles: 2 });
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
      .mockResolvedValueOnce({ id: 'new-1' });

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
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});

describe('ItemsService.list', () => {
  it('only reads the rows of the session user, with the default stable order', async () => {
    const { prisma, service } = setup();

    await service.list(USER_B, baseFilters);

    const args = prisma.item.findMany.mock.calls[0][0];
    expect(args.where).toEqual({ userId: USER_B });
    expect(args.skip).toBe(0);
    expect(args.take).toBe(20);
    expect(args.orderBy).toEqual([
      { card: { setId: 'asc' } },
      { card: { id: 'asc' } },
      { finish: 'asc' },
      { id: 'asc' },
    ]);
  });

  it('combines every filter in one query', async () => {
    const { prisma, service } = setup();

    await service.list(USER_A, {
      ...baseFilters,
      name: 'eev',
      setId: 'swsh3',
      supertype: 'Pokémon',
      rarity: 'Rare',
      finish: 'holo',
      minQuantity: 2,
    });

    expect(prisma.item.findMany.mock.calls[0][0].where).toEqual({
      userId: USER_A,
      finish: 'holo',
      quantity: { gte: 2 },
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

    expect(prisma.item.findMany.mock.calls[0][0].where.quantity).toEqual({
      gte: 2,
    });
    expect(prisma.item.findMany.mock.calls[1][0].where.quantity).toEqual({
      gte: 5,
    });
  });

  it('paginates and reports the total', async () => {
    const { prisma, service } = setup();
    prisma.item.count.mockResolvedValue(45);

    const result = await service.list(USER_A, {
      ...baseFilters,
      page: 3,
      pageSize: 10,
    });

    expect(prisma.item.findMany.mock.calls[0][0]).toMatchObject({
      skip: 20,
      take: 10,
    });
    expect(result).toMatchObject({ page: 3, pageSize: 10, total: 45 });
  });

  it('computes doubles per card and finish: max(quantity - 1, 0)', async () => {
    const { prisma, service } = setup();
    prisma.item.findMany.mockResolvedValue([
      row({ id: 1, finish: 'normal', quantity: 1 }),
      row({ id: 2, finish: 'holo', quantity: 2 }),
    ]);

    const result = await service.list(USER_A, baseFilters);

    expect(result.data.map((item) => item.doubles)).toEqual([0, 1]);
  });

  it('sorts by quantity with the requested direction', async () => {
    const { prisma, service } = setup();

    await service.list(USER_A, {
      ...baseFilters,
      sort: 'quantity',
      order: 'desc',
    });

    expect(prisma.item.findMany.mock.calls[0][0].orderBy[0]).toEqual({
      quantity: 'desc',
    });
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

describe('ItemsService.remove', () => {
  it('removes the item of the session user', async () => {
    const { prisma, service } = setup();
    prisma.item.deleteMany.mockResolvedValue({ count: 1 });

    await expect(service.remove(USER_A, 1)).resolves.toEqual({ deleted: true });
    expect(prisma.item.deleteMany).toHaveBeenCalledWith({
      where: { id: 1, userId: USER_A },
    });
  });

  it('answers 404 and removes nothing for an item of another user', async () => {
    const { prisma, service } = setup();
    prisma.item.deleteMany.mockResolvedValue({ count: 0 });

    await expect(service.remove(USER_B, 1)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
