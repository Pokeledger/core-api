import { NotFoundException } from '@nestjs/common';
import { BindersService } from './binders.service';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';

function setup() {
  const prisma = {
    binder: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    item: { findFirst: jest.fn() },
    binderCard: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn(),
      aggregate: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation(
    (operation: (tx: typeof prisma) => unknown) => operation(prisma),
  );
  return { prisma, service: new BindersService(prisma as never) };
}

describe('BindersService binders', () => {
  it('lists only the binders of the session user, filtered by name', async () => {
    const { prisma, service } = setup();

    await service.list(USER_A, { name: 'ev' });

    expect(prisma.binder.findMany).toHaveBeenCalledWith({
      where: { userId: USER_A, name: { contains: 'ev', mode: 'insensitive' } },
      orderBy: { id: 'asc' },
    });
  });

  it('treats % and _ typed in the name filter as plain characters', async () => {
    const { prisma, service } = setup();

    await service.list(USER_A, { name: '50%_\\x' });

    expect(prisma.binder.findMany).toHaveBeenCalledWith({
      where: {
        userId: USER_A,
        name: { contains: '50\\%\\_\\\\x', mode: 'insensitive' },
      },
      orderBy: { id: 'asc' },
    });
  });

  it('answers 404 for the binder of another user', async () => {
    const { prisma, service } = setup();
    prisma.binder.findFirst.mockResolvedValue(null);

    await expect(service.findById(USER_B, 7)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.binder.findFirst).toHaveBeenCalledWith({
      where: { id: 7, userId: USER_B },
    });
  });

  it('creates the binder for the session user', async () => {
    const { prisma, service } = setup();

    await service.create(USER_A, { name: 'Mes Évoli', complete: false });

    expect(prisma.binder.create).toHaveBeenCalledWith({
      data: { userId: USER_A, name: 'Mes Évoli', complete: false },
    });
  });

  it('answers 404 and changes nothing when updating the binder of another user', async () => {
    const { prisma, service } = setup();
    prisma.binder.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.update(USER_B, 7, { name: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.binder.updateMany).toHaveBeenCalledWith({
      where: { id: 7, userId: USER_B },
      data: { name: 'x' },
    });
  });

  it('updates and re-reads the binder in one transaction', async () => {
    const { prisma, service } = setup();
    prisma.binder.updateMany.mockResolvedValue({ count: 1 });
    prisma.binder.findFirst.mockResolvedValue({ id: 7, name: 'x' });

    await expect(service.update(USER_A, 7, { name: 'x' })).resolves.toEqual({
      id: 7,
      name: 'x',
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('deletes only the binder of the session user (items are kept)', async () => {
    const { prisma, service } = setup();
    prisma.binder.deleteMany.mockResolvedValue({ count: 1 });

    await expect(service.remove(USER_A, 7)).resolves.toEqual({ deleted: true });
    expect(prisma.binder.deleteMany).toHaveBeenCalledWith({
      where: { id: 7, userId: USER_A },
    });
  });

  it('answers 404 when deleting the binder of another user', async () => {
    const { prisma, service } = setup();
    prisma.binder.deleteMany.mockResolvedValue({ count: 0 });

    await expect(service.remove(USER_B, 7)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('BindersService items in a binder', () => {
  it('refuses to list the items of a binder owned by someone else', async () => {
    const { prisma, service } = setup();
    prisma.binder.findFirst.mockResolvedValue(null);

    await expect(service.listItems(USER_B, 7)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.binderCard.findMany).not.toHaveBeenCalled();
  });

  it('lists the items of an owned binder in the manual order', async () => {
    const { prisma, service } = setup();
    prisma.binder.findFirst.mockResolvedValue({ id: 7 });

    await service.listItems(USER_A, 7);

    expect(prisma.binderCard.findMany).toHaveBeenCalledWith({
      where: { binderId: 7 },
      include: {
        item: { include: { card: true }, omit: { imageScanned: true } },
      },
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
    });
  });

  it('links an item of the same user at the end of the binder', async () => {
    const { prisma, service } = setup();
    prisma.binder.findFirst.mockResolvedValue({ id: 7 });
    prisma.item.findFirst.mockResolvedValue({ cardId: 'card-1' });
    prisma.binderCard.findFirst.mockResolvedValue(null);
    prisma.binderCard.aggregate.mockResolvedValue({ _max: { position: 4 } });
    prisma.binderCard.create.mockResolvedValue({ id: 1 });

    await service.linkItem(USER_A, 7, 3);

    expect(prisma.item.findFirst).toHaveBeenCalledWith({
      where: { id: 3, userId: USER_A },
      select: { cardId: true },
    });
    expect(prisma.binderCard.create).toHaveBeenCalledWith({
      data: { binderId: 7, itemId: 3, cardId: 'card-1', position: 5 },
    });
  });

  it('puts the first item of an empty binder at position 0', async () => {
    const { prisma, service } = setup();
    prisma.binder.findFirst.mockResolvedValue({ id: 7 });
    prisma.item.findFirst.mockResolvedValue({ cardId: 'card-1' });
    prisma.binderCard.findFirst.mockResolvedValue(null);
    prisma.binderCard.aggregate.mockResolvedValue({ _max: { position: null } });

    await service.linkItem(USER_A, 7, 3);

    expect(prisma.binderCard.create).toHaveBeenCalledWith({
      data: { binderId: 7, itemId: 3, cardId: 'card-1', position: 0 },
    });
  });

  it('does not duplicate a link that already exists (RM-BND-04)', async () => {
    const { prisma, service } = setup();
    prisma.binder.findFirst.mockResolvedValue({ id: 7 });
    prisma.item.findFirst.mockResolvedValue({ cardId: 'card-1' });
    prisma.binderCard.findFirst.mockResolvedValue({
      id: 9,
      binderId: 7,
      itemId: 3,
      position: 1,
    });

    const result = await service.linkItem(USER_A, 7, 3);

    expect(prisma.binderCard.create).not.toHaveBeenCalled();
    expect(result).toMatchObject({ id: 9 });
  });

  it('refuses an item owned by another user without any write (RM-BND-03)', async () => {
    const { prisma, service } = setup();
    prisma.binder.findFirst.mockResolvedValue({ id: 7 });
    prisma.item.findFirst.mockResolvedValue(null);

    await expect(service.linkItem(USER_A, 7, 99)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.binderCard.create).not.toHaveBeenCalled();
  });

  it('refuses to link into the binder of another user', async () => {
    const { prisma, service } = setup();
    prisma.binder.findFirst.mockResolvedValue(null);

    await expect(service.linkItem(USER_B, 7, 3)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.binderCard.create).not.toHaveBeenCalled();
  });

  it('moves a link to a new position after checking the owner', async () => {
    const { prisma, service } = setup();
    prisma.binder.findFirst.mockResolvedValue({ id: 7 });
    prisma.binderCard.updateMany.mockResolvedValue({ count: 1 });
    prisma.binderCard.findFirst.mockResolvedValue({
      id: 9,
      binderId: 7,
      itemId: 3,
      position: 2,
    });

    await expect(service.moveItem(USER_A, 7, 3, 2)).resolves.toEqual({
      id: 9,
      binderId: 7,
      itemId: 3,
      position: 2,
    });

    expect(prisma.binderCard.updateMany).toHaveBeenCalledWith({
      where: { binderId: 7, itemId: 3 },
      data: { position: 2 },
    });
  });

  it('answers 404 when moving an item that is not in the binder', async () => {
    const { prisma, service } = setup();
    prisma.binder.findFirst.mockResolvedValue({ id: 7 });
    prisma.binderCard.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.moveItem(USER_A, 7, 3, 2)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('answers 404, not 500, when the link disappears right after the move', async () => {
    const { prisma, service } = setup();
    prisma.binder.findFirst.mockResolvedValue({ id: 7 });
    prisma.binderCard.updateMany.mockResolvedValue({ count: 1 });
    prisma.binderCard.findFirst.mockResolvedValue(null);

    await expect(service.moveItem(USER_A, 7, 3, 2)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('never calls update by id, which throws P2025 when the link is gone', async () => {
    const { prisma, service } = setup();
    prisma.binder.findFirst.mockResolvedValue({ id: 7 });
    prisma.binderCard.updateMany.mockResolvedValue({ count: 0 });

    await service.moveItem(USER_A, 7, 3, 2).catch(() => undefined);

    expect(prisma.binderCard.update).not.toHaveBeenCalled();
  });

  it('unlinks an item from an owned binder and never touches the quantity', async () => {
    const { prisma, service } = setup();
    prisma.binder.findFirst.mockResolvedValue({ id: 7 });
    prisma.binderCard.deleteMany.mockResolvedValue({ count: 1 });

    await expect(service.unlinkItem(USER_A, 7, 3)).resolves.toEqual({
      deleted: true,
    });
    expect(prisma.binderCard.deleteMany).toHaveBeenCalledWith({
      where: { binderId: 7, itemId: 3 },
    });
  });
});
