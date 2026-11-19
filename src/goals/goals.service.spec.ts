import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import type { CreateGoalInput } from './goal-input.pipes';
import { GoalsService } from './goals.service';

const CARD = {
  id: 'sv1-1',
  providerId: 'sv1-1',
  ownerId: null,
  setId: 'sv1',
  set: { name: 'Scarlet & Violet', total: 198 },
  name: 'Bulbasaur',
  collectionNumber: '1',
  pokedexNumbers: [1],
  rarity: 'Common',
  supertype: 'Pokémon',
  types: ['Grass'],
  subtypes: [],
  evolvesFrom: null,
  imageSmall: null,
  imageLarge: null,
  isSecret: null,
  hasNormal: null,
  hasHolo: null,
  hasReverse: null,
  status: 'active',
  updatedAt: new Date('2026-11-01T00:00:00.000Z'),
};
const USER = '11111111-1111-4111-8111-111111111111';

function setup() {
  const prisma = {
    objective: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn(),
      create: jest.fn().mockResolvedValue({ id: 5 }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    objectiveCard: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    catalogSet: { findUnique: jest.fn().mockResolvedValue({ id: 'sv1' }) },
    card: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    item: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((work: (tx: unknown) => unknown) =>
    work(prisma),
  );
  const goal = {
    id: 5,
    name: 'Ma wishlist',
    kind: 'wishlist',
    setId: null,
    set: null,
    cards: [{ targetQuantity: 2, priority: 'high', card: CARD }],
  };
  prisma.objective.findFirst.mockResolvedValue(goal);
  return {
    prisma,
    service: new GoalsService(prisma as unknown as PrismaService),
  };
}

const input = (overrides: Partial<CreateGoalInput> = {}): CreateGoalInput => ({
  name: 'Ma wishlist',
  kind: 'wishlist',
  defaultPriority: 'medium',
  targets: [],
  ...overrides,
});

describe('GoalsService', () => {
  describe('reads', () => {
    it('reads the goals and the copies owned of the user only', async () => {
      const { prisma, service } = setup();
      prisma.objective.findMany.mockResolvedValue([
        {
          id: 5,
          name: 'W',
          kind: 'wishlist',
          setId: null,
          set: null,
          cards: [{ targetQuantity: 2, priority: 'high', card: CARD }],
        },
      ]);
      prisma.item.findMany.mockResolvedValue([
        { cardId: 'sv1-1', quantity: 1 },
        { cardId: 'sv1-1', quantity: 2 },
      ]);

      const result = await service.list(USER);

      expect(prisma.objective.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { userId: USER } }),
      );
      expect(prisma.item.findMany).toHaveBeenCalledWith({
        where: { userId: USER, cardId: { in: ['sv1-1'] } },
        select: { cardId: true, quantity: true },
      });
      expect(result.items[0]).toMatchObject({
        id: '5',
        targetCount: 1,
        progress: { completed: 1, acquired: 2, target: 2, missing: 0 },
      });
    });

    it('does not read the inventory when there is no goal', async () => {
      const { prisma, service } = setup();

      expect(await service.list(USER)).toEqual({ items: [] });
      expect(prisma.item.findMany).not.toHaveBeenCalled();
    });

    it('answers GOAL_NOT_FOUND for an unknown goal or one of another account', async () => {
      const { prisma, service } = setup();
      prisma.objective.findFirst.mockResolvedValue(null);

      await expect(service.findById(USER, 9)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.objective.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 9, userId: USER } }),
      );
    });
  });

  describe('create', () => {
    it('creates a wishlist with its targets and answers the full goal', async () => {
      const { prisma, service } = setup();
      prisma.card.findMany.mockResolvedValue([{ id: 'sv1-1' }]);

      const result = await service.create(
        USER,
        input({
          targets: [{ cardId: 'sv1-1', targetQuantity: 2, priority: 'high' }],
        }),
      );

      expect(prisma.objective.create).toHaveBeenCalledWith({
        data: {
          userId: USER,
          name: 'Ma wishlist',
          kind: 'wishlist',
          setId: undefined,
          cards: {
            create: [{ cardId: 'sv1-1', targetQuantity: 2, priority: 'high' }],
          },
        },
        select: { id: true },
      });
      expect(result).toMatchObject({ id: '5', kind: 'wishlist' });
    });

    it('only sees catalog cards and local cards of the same account', async () => {
      const { prisma, service } = setup();
      prisma.card.findMany.mockResolvedValue([{ id: 'sv1-1' }]);

      await service.create(
        USER,
        input({
          targets: [{ cardId: 'sv1-1', targetQuantity: 1, priority: 'low' }],
        }),
      );

      expect(prisma.card.findMany).toHaveBeenCalledWith({
        where: {
          id: { in: ['sv1-1'] },
          OR: [{ ownerId: null }, { ownerId: USER }],
        },
        select: { id: true },
      });
    });

    it('refuses an unknown card with its position in targets', async () => {
      const { prisma, service } = setup();
      prisma.card.findMany.mockResolvedValue([{ id: 'sv1-1' }]);

      const error = await service
        .create(
          USER,
          input({
            targets: [
              { cardId: 'sv1-1', targetQuantity: 1, priority: 'low' },
              { cardId: 'ghost', targetQuantity: 1, priority: 'low' },
            ],
          }),
        )
        .catch((e: unknown) => e as BadRequestException);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'VALIDATION_FAILED',
        errors: [{ field: 'targets[1].cardId', code: 'CARD_NOT_FOUND' }],
      });
      expect(prisma.objective.create).not.toHaveBeenCalled();
    });

    it('refuses an unknown set', async () => {
      const { prisma, service } = setup();
      prisma.catalogSet.findUnique.mockResolvedValue(null);

      const error = await service
        .create(USER, input({ kind: 'set', setId: 'nope' }))
        .catch((e: unknown) => e as BadRequestException);

      expect((error as BadRequestException).getResponse()).toMatchObject({
        errors: [{ field: 'setId', code: 'NOT_FOUND' }],
      });
    });

    it('adds the base cards of a set, quantity 1, default priority (RM-GOL-02)', async () => {
      const { prisma, service } = setup();
      // 1re lecture : les cartes explicites sont visibles ; 2e : les cartes de base du set.
      prisma.card.findMany
        .mockResolvedValueOnce([{ id: 'sv1-1' }])
        .mockResolvedValueOnce([{ id: 'sv1-1' }, { id: 'sv1-2' }]);

      await service.create(
        USER,
        input({
          kind: 'set',
          setId: 'sv1',
          defaultPriority: 'low',
          targets: [{ cardId: 'sv1-1', targetQuantity: 3, priority: 'high' }],
        }),
      );

      expect(prisma.card.findMany).toHaveBeenLastCalledWith({
        where: {
          setId: 'sv1',
          ownerId: null,
          status: 'active',
          OR: [{ isSecret: false }, { isSecret: null }],
        },
        select: { id: true },
      });
      const { data } = prisma.objective.create.mock.calls[0][0] as {
        data: { setId: string; cards: { create: unknown[] } };
      };
      expect(data.setId).toBe('sv1');
      expect(data.cards.create).toEqual(
        expect.arrayContaining([
          { cardId: 'sv1-2', targetQuantity: 1, priority: 'low' },
          { cardId: 'sv1-1', targetQuantity: 3, priority: 'high' },
        ]),
      );
      expect(data.cards.create).toHaveLength(2);
    });
  });

  describe('update', () => {
    it('replaces the name and every target in one transaction', async () => {
      const { prisma, service } = setup();
      prisma.card.findMany.mockResolvedValue([{ id: 'sv1-1' }]);

      await service.update(USER, 5, {
        name: 'Neuf',
        targets: [{ cardId: 'sv1-1', targetQuantity: 4, priority: 'low' }],
      });

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.objective.updateMany).toHaveBeenCalledWith({
        where: { id: 5, userId: USER },
        data: { name: 'Neuf' },
      });
      expect(prisma.objectiveCard.deleteMany).toHaveBeenCalledWith({
        where: { objectiveId: 5 },
      });
      expect(prisma.objectiveCard.createMany).toHaveBeenCalledWith({
        data: [
          {
            objectiveId: 5,
            cardId: 'sv1-1',
            targetQuantity: 4,
            priority: 'low',
          },
        ],
      });
    });

    it('changes nothing for a goal of another account', async () => {
      const { prisma, service } = setup();
      prisma.objective.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.update(USER, 5, { name: 'x', targets: [] }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.objectiveCard.deleteMany).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('answers the removed id and touches only the goal of the user', async () => {
      const { prisma, service } = setup();

      expect(await service.remove(USER, 5)).toEqual({ id: '5' });
      expect(prisma.objective.deleteMany).toHaveBeenCalledWith({
        where: { id: 5, userId: USER },
      });
      expect(prisma.item.findMany).not.toHaveBeenCalled();
    });

    it('answers GOAL_NOT_FOUND when nothing was removed', async () => {
      const { prisma, service } = setup();
      prisma.objective.deleteMany.mockResolvedValue({ count: 0 });

      await expect(service.remove(USER, 5)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });
});
