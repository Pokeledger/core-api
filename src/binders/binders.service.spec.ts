import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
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
    $executeRaw: jest.fn(),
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
    prisma.binder.updateMany.mockResolvedValue({ count: 1 });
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
    prisma.binder.updateMany.mockResolvedValue({ count: 1 });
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
    prisma.binder.updateMany.mockResolvedValue({ count: 1 });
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
    prisma.binder.updateMany.mockResolvedValue({ count: 1 });
    prisma.item.findFirst.mockResolvedValue(null);

    await expect(service.linkItem(USER_A, 7, 99)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.binderCard.create).not.toHaveBeenCalled();
  });

  it('refuses to link into the binder of another user', async () => {
    const { prisma, service } = setup();
    prisma.binder.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.linkItem(USER_B, 7, 3)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.item.findFirst).not.toHaveBeenCalled();
    expect(prisma.binderCard.create).not.toHaveBeenCalled();
  });

  describe('one entry per card, whatever the finish (RM-BND-04)', () => {
    const uniqueViolation = () =>
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      });
    const conflictCode = (error: unknown) =>
      (error as ConflictException).getResponse();

    it('answers 409 CARD_ALREADY_IN_BINDER for another finish of a card already linked', async () => {
      const { prisma, service } = setup();
      prisma.binder.updateMany.mockResolvedValue({ count: 1 });
      prisma.item.findFirst.mockResolvedValue({ cardId: 'card-1' });
      prisma.binderCard.findFirst.mockResolvedValue({
        id: 9,
        binderId: 7,
        itemId: 4,
        cardId: 'card-1',
        position: 1,
      });

      const error = await service
        .linkItem(USER_A, 7, 3)
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect(conflictCode(error)).toMatchObject({
        code: 'CARD_ALREADY_IN_BINDER',
      });
      expect(prisma.binderCard.create).not.toHaveBeenCalled();
    });

    it('replays the loser of a race, which then finds the winner entry and gets the 409', async () => {
      const { prisma, service } = setup();
      prisma.binder.updateMany.mockResolvedValue({ count: 1 });
      prisma.item.findFirst.mockResolvedValue({ cardId: 'card-1' });
      prisma.binderCard.aggregate.mockResolvedValue({
        _max: { position: null },
      });
      // 1re tentative : rien dans le classeur, mais la gagnante ecrit avant nous (P2002).
      // 2e tentative : l'entree de la gagnante est visible.
      prisma.binderCard.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 9,
          binderId: 7,
          itemId: 4,
          cardId: 'card-1',
        });
      prisma.binderCard.create.mockRejectedValueOnce(uniqueViolation());

      const error = await service
        .linkItem(USER_A, 7, 3)
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect(conflictCode(error)).toMatchObject({
        code: 'CARD_ALREADY_IN_BINDER',
      });
      expect(prisma.binderCard.create).toHaveBeenCalledTimes(1);
    });

    it('turns a duplicate that survives every retry into the 409, never a 500', async () => {
      const { prisma, service } = setup();
      prisma.binder.updateMany.mockResolvedValue({ count: 1 });
      prisma.item.findFirst.mockResolvedValue({ cardId: 'card-1' });
      prisma.binderCard.findFirst.mockResolvedValue(null);
      prisma.binderCard.aggregate.mockResolvedValue({
        _max: { position: null },
      });
      prisma.binderCard.create.mockRejectedValue(uniqueViolation());

      const error = await service
        .linkItem(USER_A, 7, 3)
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect(conflictCode(error)).toMatchObject({
        code: 'CARD_ALREADY_IN_BINDER',
      });
      expect(prisma.binderCard.create.mock.calls.length).toBeGreaterThan(1);
    });

    it('does not hide any other failure behind the 409', async () => {
      const { prisma, service } = setup();
      prisma.binder.updateMany.mockResolvedValue({ count: 1 });
      prisma.item.findFirst.mockResolvedValue({ cardId: 'card-1' });
      prisma.binderCard.findFirst.mockResolvedValue(null);
      prisma.binderCard.aggregate.mockResolvedValue({
        _max: { position: null },
      });
      prisma.binderCard.create.mockRejectedValue(new Error('connection lost'));

      await expect(service.linkItem(USER_A, 7, 3)).rejects.toThrow(
        'connection lost',
      );
    });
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

describe('BindersService order', () => {
  it('rejects a stale revision before updating positions', async () => {
    const { prisma, service } = setup();
    prisma.binder.updateMany.mockResolvedValue({ count: 0 });
    prisma.binder.findFirst.mockResolvedValue({ id: 7 });

    await expect(
      service.saveOrder(USER_A, 7, {
        entryIds: [3],
        expectedRevision: 1,
      }),
    ).rejects.toMatchObject({ response: { code: 'REVISION_CONFLICT' } });
    expect(prisma.binderCard.findMany).not.toHaveBeenCalled();
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('rejects an entry from outside the binder before updating positions', async () => {
    const { prisma, service } = setup();
    prisma.binder.updateMany.mockResolvedValue({ count: 1 });
    prisma.binderCard.findMany.mockResolvedValue([{ id: 4 }]);

    await expect(
      service.saveOrder(USER_A, 7, {
        entryIds: [3],
        expectedRevision: 1,
      }),
    ).rejects.toMatchObject({ response: { code: 'INVALID_ORDER' } });
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('writes the complete order once and reads the result in the transaction', async () => {
    const { prisma, service } = setup();
    prisma.binder.updateMany.mockResolvedValue({ count: 1 });
    prisma.binderCard.findMany.mockResolvedValue([{ id: 4 }, { id: 3 }]);
    prisma.$executeRaw.mockResolvedValue(2);
    prisma.binder.findFirst.mockResolvedValue({
      id: 7,
      name: 'Binder',
      revision: 2,
      cards: [],
    });

    await expect(
      service.saveOrder(USER_A, 7, {
        entryIds: [3, 4],
        expectedRevision: 1,
      }),
    ).resolves.toMatchObject({ id: '7', revision: 2, sort: 'custom' });
    expect(prisma.$executeRaw).toHaveBeenCalledWith(
      expect.any(Array),
      '[3,4]',
      7,
    );
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'Serializable',
    });
  });
});

describe('BindersService enriched reads', () => {
  it('reports the full count and only the requested card possessions', async () => {
    const { prisma, service } = setup();
    prisma.binder.findMany.mockResolvedValue([
      {
        id: 7,
        name: 'Eevee',
        color: null,
        revision: 3,
        _count: { cards: 4 },
        cards: [{ itemId: 18 }, { itemId: 20 }],
      },
    ]);

    await expect(
      service.listSummaries(USER_A, { cardId: 'swsh3-136' }),
    ).resolves.toEqual({
      items: [
        {
          id: '7',
          name: 'Eevee',
          revision: 3,
          color: null,
          cardCount: 4,
          possessionIds: ['18', '20'],
        },
      ],
    });
  });

  it('returns every binder of the account for the card picker, matching or not (P2A26E1-188)', async () => {
    const { prisma, service } = setup();
    prisma.binder.findMany.mockResolvedValue([
      {
        id: 9,
        name: 'Vide',
        color: null,
        revision: 0,
        _count: { cards: 0 },
        cards: [],
      },
      {
        id: 7,
        name: 'Avec Eevee',
        color: '#123ABC',
        revision: 2,
        _count: { cards: 3 },
        cards: [{ itemId: 18 }],
      },
      {
        id: 8,
        name: 'Bulbasaur seulement',
        color: null,
        revision: 1,
        _count: { cards: 1 },
        cards: [],
      },
    ]);

    await expect(
      service.listSummaries(USER_A, { cardId: 'swsh3-136' }),
    ).resolves.toEqual({
      items: [
        expect.objectContaining({ id: '7', possessionIds: ['18'] }),
        expect.objectContaining({ id: '8', possessionIds: [] }),
        expect.objectContaining({ id: '9', cardCount: 0, possessionIds: [] }),
      ],
    });
    // Aucun filtre d'exclusion des classeurs : seule la sélection des liens dépend de la carte.
    expect(prisma.binder.findMany).toHaveBeenCalledWith({
      where: { userId: USER_A },
      select: expect.objectContaining({
        cards: {
          where: { item: { cardId: 'swsh3-136', userId: USER_A } },
          select: { itemId: true },
          orderBy: { itemId: 'asc' },
        },
      }),
    });
  });

  it('keeps the name filter alongside cardId without excluding binders', async () => {
    const { prisma, service } = setup();
    prisma.binder.findMany.mockResolvedValue([]);

    await service.listSummaries(USER_A, { cardId: 'swsh3-136', name: 'ee' });
    expect(prisma.binder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: USER_A,
          name: { contains: 'ee', mode: 'insensitive' },
        },
      }),
    );
  });

  it('sorts the view while keeping the original positions and integrated quantities', async () => {
    const { prisma, service } = setup();
    const card = {
      id: 'a',
      ownerId: null,
      name: 'A',
      collectionNumber: '10',
      pokedexNumbers: [],
    };
    const first = {
      id: 3,
      position: 0,
      item: { id: 14, quantity: 3, finish: 'holo', card },
    };
    const second = {
      id: 4,
      position: 1,
      item: {
        ...first.item,
        id: 15,
        card: { ...card, id: 'b', collectionNumber: '2' },
      },
    };
    prisma.binder.findFirst.mockResolvedValue({
      id: 7,
      name: 'Binder',
      color: null,
      revision: 3,
      cards: [first, second],
    });

    const sorted = await service.readDetail(USER_A, 7, 'number');
    expect(sorted.entries).toMatchObject([
      { id: '4', position: 2 },
      {
        id: '3',
        position: 1,
        possession: { id: '14', quantity: 3, duplicates: 2 },
      },
    ]);
    const personal = await service.readDetail(USER_A, 7, 'custom');
    expect(personal.entries.map(({ id }) => id)).toEqual(['3', '4']);
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });
});

// P2A26E1-187 : ecritures d'un classeur existant avec `expectedRevision`.
describe('BindersService revision checks on writes (P2A26E1-187)', () => {
  const stale = { response: { code: 'REVISION_CONFLICT' } };
  const detailOf = (revision: number) => ({
    id: 7,
    name: 'Classeur',
    color: null,
    revision,
    cards: [],
  });

  describe('update', () => {
    it('compares the revision in the same UPDATE and mutates once', async () => {
      const { prisma, service } = setup();
      prisma.binder.updateMany.mockResolvedValue({ count: 1 });
      prisma.binder.findFirst.mockResolvedValue({ id: 7, revision: 5 });

      await service.update(USER_A, 7, { name: 'B', expectedRevision: 4 });

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.binder.updateMany).toHaveBeenCalledWith({
        where: { id: 7, userId: USER_A, revision: 4 },
        data: { name: 'B' },
      });
    });

    it('rejects a stale revision with 409 and never reads the binder back', async () => {
      const { prisma, service } = setup();
      prisma.binder.updateMany.mockResolvedValue({ count: 0 });
      prisma.binder.findFirst.mockResolvedValue({ id: 7 });

      await expect(
        service.update(USER_A, 7, { name: 'B', expectedRevision: 1 }),
      ).rejects.toMatchObject(stale);
      expect(prisma.binder.updateMany).toHaveBeenCalledTimes(1);
    });

    it('answers 404, not 409, for a binder of another user or a missing one', async () => {
      const { prisma, service } = setup();
      prisma.binder.updateMany.mockResolvedValue({ count: 0 });
      prisma.binder.findFirst.mockResolvedValue(null);

      await expect(
        service.update(USER_B, 7, { name: 'B', expectedRevision: 1 }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('keeps the historical path without revision: no revision in the condition', async () => {
      const { prisma, service } = setup();
      prisma.binder.updateMany.mockResolvedValue({ count: 1 });
      prisma.binder.findFirst.mockResolvedValue({ id: 7 });

      await service.update(USER_A, 7, { name: 'B' });

      expect(prisma.binder.updateMany).toHaveBeenCalledWith({
        where: { id: 7, userId: USER_A },
        data: { name: 'B' },
      });
    });

    it('answers the v2 detail in the same transaction', async () => {
      const { prisma, service } = setup();
      prisma.binder.updateMany.mockResolvedValue({ count: 1 });
      prisma.binder.findFirst.mockResolvedValue(detailOf(5));

      const result = await service.update(
        USER_A,
        7,
        { name: 'B', expectedRevision: 4 },
        { v2: true },
      );

      expect(result).toMatchObject({
        id: '7',
        revision: 5,
        sort: 'custom',
        entries: [],
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });
  });

  describe('create', () => {
    it('answers the v2 detail of the new binder without any revision to compare', async () => {
      const { prisma, service } = setup();
      prisma.binder.create.mockResolvedValue({ id: 7 });
      prisma.binder.findFirst.mockResolvedValue(detailOf(0));

      const result = await service.create(
        USER_A,
        { name: 'Classeur', complete: false },
        { v2: true },
      );

      expect(result).toMatchObject({ id: '7', revision: 0, entries: [] });
      expect(prisma.binder.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('linkItem', () => {
    const arrange = () => {
      const ctx = setup();
      ctx.prisma.item.findFirst.mockResolvedValue({ cardId: 'card-1' });
      ctx.prisma.binderCard.findFirst.mockResolvedValue(null);
      ctx.prisma.binderCard.aggregate.mockResolvedValue({
        _max: { position: 1 },
      });
      ctx.prisma.binderCard.create.mockResolvedValue({ id: 9, itemId: 3 });
      return ctx;
    };

    // P2A26E1-216 : l'ajout verrouille le classeur sans comparer la revision.
    it('locks the binder row without comparing the revision, in Read Committed', async () => {
      const { prisma, service } = arrange();
      prisma.binder.updateMany.mockResolvedValue({ count: 1 });

      await service.linkItem(USER_A, 7, 3, { expectedRevision: 4 });

      expect(prisma.binder.updateMany).toHaveBeenCalledWith({
        where: { id: 7, userId: USER_A },
        data: { revision: { increment: 0 } },
      });
      expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: 'ReadCommitted',
      });
      expect(prisma.binderCard.create).toHaveBeenCalledTimes(1);
    });

    it('links with a stale revision instead of answering 409 (P2A26E1-216)', async () => {
      const { prisma, service } = arrange();
      prisma.binder.updateMany.mockResolvedValue({ count: 1 });

      await expect(
        service.linkItem(USER_A, 7, 3, { expectedRevision: 1 }),
      ).resolves.toMatchObject({ id: 9 });
      expect(prisma.binderCard.create).toHaveBeenCalledWith({
        data: { binderId: 7, itemId: 3, cardId: 'card-1', position: 2 },
      });
    });

    it('answers 404 for the binder of another user, with or without revision', async () => {
      const { prisma, service } = arrange();
      prisma.binder.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.linkItem(USER_B, 7, 3, { expectedRevision: 1 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.linkItem(USER_B, 7, 3)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.binderCard.create).not.toHaveBeenCalled();
    });

    it('does not write when the same possession is already linked', async () => {
      const { prisma, service } = arrange();
      prisma.binder.updateMany.mockResolvedValue({ count: 1 });
      prisma.binderCard.findFirst.mockResolvedValue({ id: 9, itemId: 3 });

      await expect(
        service.linkItem(USER_A, 7, 3, { expectedRevision: 4 }),
      ).resolves.toMatchObject({ id: 9 });
      expect(prisma.binderCard.create).not.toHaveBeenCalled();
    });

    it('does not write and answers 409 CARD_ALREADY_IN_BINDER for another finish', async () => {
      const { prisma, service } = arrange();
      prisma.binder.updateMany.mockResolvedValue({ count: 1 });
      prisma.binderCard.findFirst.mockResolvedValue({ id: 9, itemId: 4 });

      await expect(
        service.linkItem(USER_A, 7, 3, { expectedRevision: 4 }),
      ).rejects.toMatchObject({
        response: { code: 'CARD_ALREADY_IN_BINDER' },
      });
      expect(prisma.binderCard.create).not.toHaveBeenCalled();
    });

    it('answers the v2 detail, also for an already linked possession', async () => {
      const { prisma, service } = arrange();
      prisma.binder.updateMany.mockResolvedValue({ count: 1 });
      prisma.binder.findFirst.mockResolvedValue(detailOf(5));

      const created = await service.linkItem(USER_A, 7, 3, {
        expectedRevision: 4,
        v2: true,
      });
      prisma.binderCard.findFirst.mockResolvedValue({ id: 9, itemId: 3 });
      const again = await service.linkItem(USER_A, 7, 3, { v2: true });

      expect(created).toMatchObject({ id: '7', revision: 5, sort: 'custom' });
      expect(again).toMatchObject({ id: '7', sort: 'custom' });
      expect(prisma.binderCard.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('unlinkItem', () => {
    it('locks on the expected revision then deletes in one transaction', async () => {
      const { prisma, service } = setup();
      prisma.binder.updateMany.mockResolvedValue({ count: 1 });
      prisma.binderCard.deleteMany.mockResolvedValue({ count: 1 });

      await expect(
        service.unlinkItem(USER_A, 7, 3, { expectedRevision: 4 }),
      ).resolves.toEqual({ deleted: true });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.binder.updateMany).toHaveBeenCalledWith({
        where: { id: 7, userId: USER_A, revision: 4 },
        data: { revision: { increment: 0 } },
      });
    });

    it('rejects a stale revision with 409 and deletes nothing', async () => {
      const { prisma, service } = setup();
      prisma.binder.updateMany.mockResolvedValue({ count: 0 });
      prisma.binder.findFirst.mockResolvedValue({ id: 7 });

      await expect(
        service.unlinkItem(USER_A, 7, 3, { expectedRevision: 1 }),
      ).rejects.toMatchObject(stale);
      expect(prisma.binderCard.deleteMany).not.toHaveBeenCalled();
    });

    it('answers 404 for another user binder or an absent link', async () => {
      const { prisma, service } = setup();
      prisma.binder.updateMany.mockResolvedValue({ count: 1 });
      prisma.binderCard.deleteMany.mockResolvedValue({ count: 0 });
      await expect(
        service.unlinkItem(USER_A, 7, 3, { expectedRevision: 4 }),
      ).rejects.toBeInstanceOf(NotFoundException);

      prisma.binder.updateMany.mockResolvedValue({ count: 0 });
      prisma.binder.findFirst.mockResolvedValue(null);
      await expect(
        service.unlinkItem(USER_B, 7, 3, { expectedRevision: 4 }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('answers the v2 detail after the removal', async () => {
      const { prisma, service } = setup();
      prisma.binder.findFirst.mockResolvedValue(detailOf(6));
      prisma.binderCard.deleteMany.mockResolvedValue({ count: 1 });

      await expect(
        service.unlinkItem(USER_A, 7, 3, { v2: true }),
      ).resolves.toMatchObject({ id: '7', revision: 6, sort: 'custom' });
    });
  });
});
