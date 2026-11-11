import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ObjectivesService } from './objectives.service';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';

function card(id: string, name: string, over: Record<string, unknown> = {}) {
  return {
    id,
    ownerId: null,
    name,
    setId: null,
    set: null,
    collectionNumber: null,
    rarity: null,
    supertype: null,
    types: [],
    pokedexNumbers: [],
    imageSmall: null,
    hasNormal: null,
    hasHolo: null,
    hasReverse: null,
    isSecret: false,
    ...over,
  };
}

function objective(
  id: number,
  targets: Array<{
    id: number;
    cardId: string;
    targetQuantity: number;
    priority: 'high' | 'medium' | 'low';
    card: ReturnType<typeof card>;
  }>,
  over: Record<string, unknown> = {},
) {
  return {
    id,
    userId: USER_A,
    name: `Goal ${id}`,
    kind: 'wishlist',
    setId: null,
    set: null,
    defaultPriority: 'medium',
    cards: targets.map((target) => ({ obtained: false, ...target })),
    ...over,
  };
}

function setup() {
  const prisma = {
    objective: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    objectiveCard: {
      createMany: jest.fn(),
      deleteMany: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
      findFirst: jest.fn(),
    },
    card: { findMany: jest.fn().mockResolvedValue([]) },
    item: { findMany: jest.fn().mockResolvedValue([]) },
    catalogSet: { findUnique: jest.fn() },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation(
    (operation: (tx: typeof prisma) => unknown) => operation(prisma),
  );
  return { prisma, service: new ObjectivesService(prisma as never) };
}

describe('ObjectivesService goals contract', () => {
  it('lists goals with owned quantities and progress from the session user inventory', async () => {
    const { prisma, service } = setup();
    const eevee = card('sv3pt5-133', 'Eevee', {
      setId: 'sv3pt5',
      collectionNumber: '133',
      hasNormal: true,
    });
    const umbreon = card('sv8pt5-60', 'Umbreon');
    prisma.objective.findMany.mockResolvedValue([
      objective(3, [
        {
          id: 1,
          cardId: eevee.id,
          targetQuantity: 2,
          priority: 'high',
          card: eevee,
        },
        {
          id: 2,
          cardId: umbreon.id,
          targetQuantity: 1,
          priority: 'medium',
          card: umbreon,
        },
      ]),
    ]);
    prisma.item.findMany.mockResolvedValue([{ cardId: eevee.id, quantity: 2 }]);

    await expect(service.list(USER_A)).resolves.toEqual({
      items: [
        {
          id: '3',
          name: 'Goal 3',
          kind: 'wishlist',
          setId: null,
          setName: null,
          targetCount: 2,
          progress: { completed: 1, total: 2 },
        },
      ],
    });
    expect(prisma.item.findMany).toHaveBeenCalledWith({
      where: { userId: USER_A, cardId: { in: [eevee.id, umbreon.id] } },
      select: { cardId: true, quantity: true },
    });
  });

  it('returns detailed goals with cards and dynamically recalculated owned amounts', async () => {
    const { prisma, service } = setup();
    const eevee = card('sv3pt5-133', 'Eevee', {
      setId: 'sv3pt5',
      collectionNumber: '133',
      hasNormal: true,
      set: { name: '151', total: 165 },
    });
    prisma.objective.findFirst.mockResolvedValue(
      objective(
        3,
        [
          {
            id: 1,
            cardId: eevee.id,
            targetQuantity: 2,
            priority: 'high',
            card: eevee,
          },
        ],
        {
          name: 'Compléter 151',
          kind: 'set',
          setId: 'sv3pt5',
          set: { name: '151' },
        },
      ),
    );
    prisma.item.findMany.mockResolvedValue([
      { cardId: eevee.id, quantity: 1 },
      { cardId: eevee.id, quantity: 1 },
    ]);

    await expect(service.findById(USER_A, 3)).resolves.toEqual({
      id: '3',
      name: 'Compléter 151',
      kind: 'set',
      setId: 'sv3pt5',
      setName: '151',
      progress: { completed: 1, total: 1 },
      targets: [
        {
          card: {
            id: eevee.id,
            name: 'Eevee',
            setId: 'sv3pt5',
            setName: '151',
            number: '133',
            printedTotal: 165,
            rarity: null,
            supertype: null,
            types: [],
            nationalPokedexNumbers: [],
            imageSmall: null,
            availableFinishes: ['normal'],
            isLocal: false,
          },
          targetQuantity: 2,
          priority: 'high',
          owned: 2,
          isSecret: false,
        },
      ],
    });
  });

  it('aggregates missing copies once per card using the highest priority and largest shortage', async () => {
    const { prisma, service } = setup();
    const eevee = card('sv3pt5-133', 'Eevee');
    const umbreon = card('sv8pt5-60', 'Umbreon');
    prisma.objective.findMany.mockResolvedValue([
      objective(1, [
        {
          id: 1,
          cardId: eevee.id,
          targetQuantity: 3,
          priority: 'low',
          card: eevee,
        },
        {
          id: 2,
          cardId: umbreon.id,
          targetQuantity: 1,
          priority: 'high',
          card: umbreon,
        },
      ]),
      objective(2, [
        {
          id: 3,
          cardId: eevee.id,
          targetQuantity: 2,
          priority: 'high',
          card: eevee,
        },
      ]),
    ]);
    prisma.item.findMany.mockResolvedValue([{ cardId: eevee.id, quantity: 1 }]);

    await expect(service.missing(USER_A)).resolves.toEqual({
      items: [
        {
          card: expect.objectContaining({ id: eevee.id, name: 'Eevee' }),
          missing: 2,
          priority: 'high',
          goalCount: 2,
        },
        {
          card: expect.objectContaining({ id: umbreon.id, name: 'Umbreon' }),
          missing: 1,
          priority: 'high',
          goalCount: 1,
        },
      ],
    });
  });

  it('creates a goal and all targets atomically', async () => {
    const { prisma, service } = setup();
    const eevee = card('sv3pt5-133', 'Eevee');
    prisma.card.findMany.mockResolvedValue([{ id: eevee.id }]);
    prisma.objective.create.mockResolvedValue({ id: 7 });
    prisma.objective.findFirst.mockResolvedValue(
      objective(7, [
        {
          id: 1,
          cardId: eevee.id,
          targetQuantity: 2,
          priority: 'high',
          card: eevee,
        },
      ]),
    );

    await service.create(USER_A, {
      name: 'Ma wishlist',
      kind: 'wishlist',
      defaultPriority: 'medium',
      targets: [{ cardId: eevee.id, targetQuantity: 2, priority: 'high' }],
    });

    expect(prisma.objective.create).toHaveBeenCalledWith({
      data: {
        userId: USER_A,
        name: 'Ma wishlist',
        kind: 'wishlist',
        setId: null,
        defaultPriority: 'medium',
        binderId: null,
        percentCompletion: 0,
      },
      select: { id: true },
    });
    expect(prisma.objectiveCard.createMany).toHaveBeenCalledWith({
      data: [
        {
          objectiveId: 7,
          cardId: eevee.id,
          targetQuantity: 2,
          priority: 'high',
          obtained: false,
        },
      ],
    });
  });

  it('creates set goals with base cards and replaces explicit defaults', async () => {
    const { prisma, service } = setup();
    prisma.catalogSet.findUnique.mockResolvedValue({ id: 'sv3pt5' });
    prisma.card.findMany
      .mockResolvedValueOnce([{ id: 'sv3pt5-1' }])
      .mockResolvedValueOnce([{ id: 'sv3pt5-1' }, { id: 'sv3pt5-2' }]);
    prisma.objective.create.mockResolvedValue({ id: 8 });
    prisma.objective.findFirst.mockResolvedValue(
      objective(
        8,
        [
          {
            id: 1,
            cardId: 'sv3pt5-1',
            targetQuantity: 3,
            priority: 'high',
            card: card('sv3pt5-1', 'Card 1'),
          },
        ],
        { kind: 'set', setId: 'sv3pt5', set: { name: '151' } },
      ),
    );

    await service.create(USER_A, {
      name: '151',
      kind: 'set',
      setId: 'sv3pt5',
      defaultPriority: 'low',
      targets: [
        {
          cardId: 'sv3pt5-1',
          targetQuantity: 3,
          priority: 'high',
        },
      ],
    });

    expect(prisma.objectiveCard.createMany).toHaveBeenCalledWith({
      data: [
        {
          objectiveId: 8,
          cardId: 'sv3pt5-1',
          targetQuantity: 3,
          priority: 'high',
          obtained: false,
        },
        {
          objectiveId: 8,
          cardId: 'sv3pt5-2',
          targetQuantity: 1,
          priority: 'low',
          obtained: false,
        },
      ],
    });
  });

  it('replaces goal targets when updating and does not permit editing another user goal', async () => {
    const { prisma, service } = setup();
    prisma.objective.findFirst.mockResolvedValue(
      objective(5, [], { name: 'Old name' }),
    );
    prisma.objective.updateMany.mockResolvedValue({ count: 1 });
    prisma.objectiveCard.deleteMany.mockResolvedValue({ count: 0 });
    prisma.objective.findFirst.mockResolvedValue(
      objective(5, [], { name: 'Updated' }),
    );

    await expect(
      service.update(USER_A, 5, { name: 'Updated', targets: [] }),
    ).resolves.toMatchObject({ name: 'Updated', targets: [] });
    expect(prisma.objectiveCard.deleteMany).toHaveBeenCalledWith({
      where: { objectiveId: 5 },
    });

    prisma.objective.findFirst.mockResolvedValue(null);
    await expect(
      service.update(USER_B, 5, { name: 'Wrong user', targets: [] }),
    ).rejects.toMatchObject({ response: { code: 'GOAL_NOT_FOUND' } });
  });

  it('rejects duplicate targets before writing', async () => {
    const { prisma, service } = setup();
    const input = {
      name: 'Ma wishlist',
      kind: 'wishlist' as const,
      defaultPriority: 'medium' as const,
      targets: [
        { cardId: 'sv3pt5-133', targetQuantity: 1, priority: 'high' as const },
        { cardId: 'sv3pt5-133', targetQuantity: 2, priority: 'low' as const },
      ],
    };

    await expect(service.create(USER_A, input)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.objective.create).not.toHaveBeenCalled();
  });

  it('returns a contract 404 for another user goal and returns its id on delete', async () => {
    const { prisma, service } = setup();
    prisma.objective.findFirst.mockResolvedValue(null);
    prisma.objective.deleteMany.mockResolvedValue({ count: 0 });

    await expect(service.findById(USER_B, 4)).rejects.toMatchObject({
      response: { code: 'GOAL_NOT_FOUND' },
    });
    await expect(service.remove(USER_B, 4)).rejects.toBeInstanceOf(
      NotFoundException,
    );

    prisma.objective.deleteMany.mockResolvedValue({ count: 1 });
    await expect(service.remove(USER_A, 4)).resolves.toEqual({ id: '4' });
  });
});
