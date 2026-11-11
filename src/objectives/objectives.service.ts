import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type {
  CreateGoalInput,
  CreateObjectiveCardInput,
  GoalTargetInput,
  UpdateGoalInput,
  UpdateObjectiveCardInput,
} from './objective-input.pipes';

const goalInclude = {
  set: true,
  cards: { include: { card: { include: { set: true } } } },
} satisfies Prisma.ObjectiveInclude;

type GoalRecord = Prisma.ObjectiveGetPayload<{ include: typeof goalInclude }>;
type GoalCardRecord = GoalRecord['cards'][number];
type GoalCardDto = {
  id: string;
  name: string;
  setId: string | null;
  setName: string | null;
  number: string | null;
  printedTotal: number | null;
  rarity: string | null;
  supertype: string | null;
  types: string[];
  nationalPokedexNumbers: number[];
  imageSmall: string | null;
  availableFinishes: string[];
  isLocal: boolean;
};

const priorityOrder = { high: 0, medium: 1, low: 2 } as const;
const availableFinishes = ['normal', 'holo', 'reverse'] as const;

function validationError(field: string, code: string): never {
  throw new BadRequestException({
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    errors: [{ field, code }],
  });
}

@Injectable()
export class ObjectivesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string) {
    const objectives = await this.prisma.objective.findMany({
      where: { userId },
      include: goalInclude,
      orderBy: { name: 'asc' },
      take: 100,
    });
    const owned = await this.ownedCounts(
      userId,
      objectives.flatMap((objective) =>
        objective.cards.map(({ cardId }) => cardId),
      ),
    );
    return {
      items: objectives.map((objective) => this.summary(objective, owned)),
    };
  }

  async missing(userId: string) {
    const objectives = await this.prisma.objective.findMany({
      where: { userId },
      include: goalInclude,
      orderBy: { name: 'asc' },
      take: 100,
    });
    const owned = await this.ownedCounts(
      userId,
      objectives.flatMap((objective) =>
        objective.cards.map(({ cardId }) => cardId),
      ),
    );
    const missingByCard = new Map<
      string,
      {
        card: GoalCardDto;
        missing: number;
        priority: GoalCardRecord['priority'];
        goalIds: Set<number>;
      }
    >();

    for (const objective of objectives) {
      for (const target of objective.cards) {
        const missing = Math.max(
          target.targetQuantity - (owned.get(target.cardId) ?? 0),
          0,
        );
        if (missing === 0) continue;
        const existing = missingByCard.get(target.cardId);
        if (existing) {
          existing.missing = Math.max(existing.missing, missing);
          if (
            priorityOrder[target.priority] < priorityOrder[existing.priority]
          ) {
            existing.priority = target.priority;
          }
          existing.goalIds.add(objective.id);
        } else {
          missingByCard.set(target.cardId, {
            card: this.cardDto(target.card),
            missing,
            priority: target.priority,
            goalIds: new Set([objective.id]),
          });
        }
      }
    }

    const items = [...missingByCard.values()]
      .sort(
        (a, b) =>
          priorityOrder[a.priority] - priorityOrder[b.priority] ||
          a.card.name.localeCompare(b.card.name),
      )
      .map(({ goalIds, ...item }) => ({ ...item, goalCount: goalIds.size }));
    return { items };
  }

  async findById(userId: string, objectiveId: number) {
    const objective = await this.prisma.objective.findFirst({
      where: { id: objectiveId, userId },
      include: goalInclude,
    });
    if (!objective) throw this.goalNotFound();

    const owned = await this.ownedCounts(
      userId,
      objective.cards.map(({ cardId }) => cardId),
    );
    const targets = objective.cards
      .map((target) => this.targetDto(target, owned))
      .sort((a, b) => a.card.name.localeCompare(b.card.name));
    const progressTargets = targets.filter(
      (target) => objective.kind !== 'set' || !target.isSecret,
    );

    return {
      id: String(objective.id),
      name: objective.name,
      kind: objective.kind,
      setId: objective.setId,
      setName: objective.set?.name ?? null,
      progress: this.progress(progressTargets),
      targets,
    };
  }

  async create(userId: string, input: CreateGoalInput) {
    const explicitTargets = this.uniqueTargets(input.targets);
    if (input.kind === 'set') {
      const set = await this.prisma.catalogSet.findUnique({
        where: { id: input.setId },
        select: { id: true },
      });
      if (!set) return validationError('setId', 'NOT_FOUND');
    }
    await this.assertVisibleCards(userId, explicitTargets);

    const targets =
      input.kind === 'set'
        ? await this.setTargets(input, explicitTargets)
        : explicitTargets;
    const objective = await this.prisma.$transaction(async (tx) => {
      const created = await tx.objective.create({
        data: {
          userId,
          name: input.name,
          kind: input.kind,
          setId: input.kind === 'set' ? input.setId : null,
          defaultPriority: input.defaultPriority,
          binderId: null,
          percentCompletion: 0,
        },
        select: { id: true },
      });
      if (targets.length > 0) {
        await tx.objectiveCard.createMany({
          data: targets.map((target) => ({
            objectiveId: created.id,
            cardId: target.cardId,
            targetQuantity: target.targetQuantity,
            priority: target.priority,
            obtained: false,
          })),
        });
      }
      return created;
    });
    return this.findById(userId, objective.id);
  }

  async update(userId: string, objectiveId: number, input: UpdateGoalInput) {
    await this.assertOwnsObjective(userId, objectiveId);
    const targets = this.uniqueTargets(input.targets);
    await this.assertVisibleCards(userId, targets);

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.objective.updateMany({
        where: { id: objectiveId, userId },
        data: { name: input.name },
      });
      if (updated.count === 0) throw this.goalNotFound();

      await tx.objectiveCard.deleteMany({ where: { objectiveId } });
      if (targets.length > 0) {
        await tx.objectiveCard.createMany({
          data: targets.map((target) => ({
            objectiveId,
            cardId: target.cardId,
            targetQuantity: target.targetQuantity,
            priority: target.priority,
            obtained: false,
          })),
        });
      }
    });
    return this.findById(userId, objectiveId);
  }

  async remove(userId: string, objectiveId: number) {
    const result = await this.prisma.objective.deleteMany({
      where: { id: objectiveId, userId },
    });
    if (result.count === 0) throw this.goalNotFound();
    return { id: String(objectiveId) };
  }

  async createCard(
    userId: string,
    objectiveId: number,
    input: CreateObjectiveCardInput,
  ) {
    await this.assertOwnsObjective(userId, objectiveId);
    await this.assertVisibleCards(userId, [
      { cardId: input.cardId, targetQuantity: 1, priority: 'medium' },
    ]);
    const objective = await this.prisma.objective.findFirst({
      where: { id: objectiveId, userId },
      select: { defaultPriority: true },
    });
    if (!objective) throw this.goalNotFound();
    const card = await this.prisma.objectiveCard.create({
      data: {
        objectiveId,
        cardId: input.cardId,
        obtained: input.obtained,
        targetQuantity: 1,
        priority: objective.defaultPriority,
      },
    });
    await this.updateStoredCompletion(objectiveId);
    return card;
  }

  async updateCard(
    userId: string,
    objectiveId: number,
    objectiveCardId: number,
    input: UpdateObjectiveCardInput,
  ) {
    await this.assertOwnsObjective(userId, objectiveId);
    if (input.cardId !== undefined) {
      await this.assertVisibleCards(userId, [
        { cardId: input.cardId, targetQuantity: 1, priority: 'medium' },
      ]);
    }
    const result = await this.prisma.objectiveCard.updateMany({
      where: { id: objectiveCardId, objectiveId },
      data: input,
    });
    if (result.count === 0) {
      throw new NotFoundException('Objective card not found');
    }
    const objectiveCard = await this.prisma.objectiveCard.findFirst({
      where: { id: objectiveCardId, objectiveId },
    });
    if (!objectiveCard) {
      throw new NotFoundException('Objective card not found');
    }
    await this.updateStoredCompletion(objectiveId);
    return objectiveCard;
  }

  async removeCard(
    userId: string,
    objectiveId: number,
    objectiveCardId: number,
  ) {
    await this.assertOwnsObjective(userId, objectiveId);
    const result = await this.prisma.objectiveCard.deleteMany({
      where: { id: objectiveCardId, objectiveId },
    });
    if (result.count === 0) {
      throw new NotFoundException('Objective card not found');
    }
    await this.updateStoredCompletion(objectiveId);
    return { deleted: true };
  }

  async createFromSet(userId: string, setId: string, binderId: number) {
    await this.assertOwnsBinder(userId, binderId);
    const set = await this.prisma.catalogSet.findUnique({
      where: { id: setId },
    });
    if (!set) throw new NotFoundException('Set not found');
    const cards = await this.prisma.card.findMany({
      where: { setId, ownerId: null, isSecret: false },
      select: { id: true },
      orderBy: { name: 'asc' },
    });
    const objective = await this.prisma.$transaction(async (tx) => {
      const created = await tx.objective.create({
        data: {
          userId,
          binderId,
          name: set.name,
          kind: 'set',
          setId,
          defaultPriority: 'medium',
          percentCompletion: 0,
        },
        select: { id: true },
      });
      if (cards.length > 0) {
        const ownedCards = await tx.binderCard.findMany({
          where: {
            binderId,
            item: { userId, cardId: { in: cards.map(({ id }) => id) } },
          },
          select: { item: { select: { cardId: true } } },
        });
        const ownedCardIds = new Set(
          ownedCards.map((entry) => entry.item.cardId),
        );
        await tx.objectiveCard.createMany({
          data: cards.map((card) => ({
            objectiveId: created.id,
            cardId: card.id,
            targetQuantity: 1,
            priority: 'medium',
            obtained: ownedCardIds.has(card.id),
          })),
        });
      }
      return created;
    });
    return this.findById(userId, objective.id);
  }

  private async setTargets(
    input: CreateGoalInput,
    explicitTargets: GoalTargetInput[],
  ): Promise<GoalTargetInput[]> {
    const cards = await this.prisma.card.findMany({
      where: {
        setId: input.setId,
        ownerId: null,
        isSecret: false,
      },
      select: { id: true },
      orderBy: { name: 'asc' },
    });
    const targets = new Map<string, GoalTargetInput>(
      cards.map(({ id }) => [
        id,
        {
          cardId: id,
          targetQuantity: 1,
          priority: input.defaultPriority,
        },
      ]),
    );
    for (const target of explicitTargets) targets.set(target.cardId, target);
    return [...targets.values()];
  }

  private uniqueTargets(targets: GoalTargetInput[]): GoalTargetInput[] {
    const seen = new Set<string>();
    for (const [index, target] of targets.entries()) {
      if (seen.has(target.cardId)) {
        return validationError(`targets[${index}].cardId`, 'DUPLICATE_CARD');
      }
      seen.add(target.cardId);
    }
    return targets;
  }

  private async assertVisibleCards(
    userId: string,
    targets: GoalTargetInput[],
  ): Promise<void> {
    const cardIds = [...new Set(targets.map(({ cardId }) => cardId))];
    if (cardIds.length === 0) return;
    const visibleCards = await this.prisma.card.findMany({
      where: {
        id: { in: cardIds },
        OR: [{ ownerId: null }, { ownerId: userId }],
      },
      select: { id: true },
    });
    const visibleIds = new Set(visibleCards.map(({ id }) => id));
    const missingIndex = targets.findIndex(
      ({ cardId }) => !visibleIds.has(cardId),
    );
    if (missingIndex !== -1) {
      validationError(`targets[${missingIndex}].cardId`, 'CARD_NOT_FOUND');
    }
  }

  private async ownedCounts(
    userId: string,
    cardIds: string[],
  ): Promise<Map<string, number>> {
    const ids = [...new Set(cardIds)];
    if (ids.length === 0) return new Map();
    const items = await this.prisma.item.findMany({
      where: { userId, cardId: { in: ids } },
      select: { cardId: true, quantity: true },
    });
    const counts = new Map<string, number>();
    for (const item of items) {
      counts.set(item.cardId, (counts.get(item.cardId) ?? 0) + item.quantity);
    }
    return counts;
  }

  private summary(objective: GoalRecord, owned: Map<string, number>) {
    const targets = objective.cards.map((target) =>
      this.targetDto(target, owned),
    );
    const counted = targets.filter(
      (target) => objective.kind !== 'set' || !target.isSecret,
    );
    return {
      id: String(objective.id),
      name: objective.name,
      kind: objective.kind,
      setId: objective.setId,
      setName: objective.set?.name ?? null,
      targetCount: targets.length,
      progress: this.progress(counted),
    };
  }

  private targetDto(target: GoalCardRecord, owned: Map<string, number>) {
    return {
      card: this.cardDto(target.card),
      targetQuantity: target.targetQuantity,
      priority: target.priority,
      owned: owned.get(target.cardId) ?? 0,
      isSecret: target.card.isSecret ?? false,
    };
  }

  private cardDto(card: GoalCardRecord['card']) {
    const isLocal = card.ownerId !== null;
    const finishes = [
      ...(card.hasNormal ? ['normal'] : []),
      ...(card.hasHolo ? ['holo'] : []),
      ...(card.hasReverse ? ['reverse'] : []),
    ];
    return {
      id: card.id,
      name: card.name,
      setId: isLocal ? null : card.setId,
      setName: isLocal ? null : (card.set?.name ?? null),
      number: isLocal
        ? card.collectionNumber
        : (card.collectionNumber?.split('/')[0] ?? null),
      printedTotal: isLocal ? null : (card.set?.total ?? null),
      rarity: card.rarity,
      supertype: card.supertype,
      types: card.types,
      nationalPokedexNumbers: card.pokedexNumbers,
      imageSmall: card.imageSmall,
      availableFinishes:
        finishes.length > 0 ? finishes : [...availableFinishes],
      isLocal,
    };
  }

  private progress(
    targets: Array<{
      targetQuantity: number;
      owned: number;
    }>,
  ) {
    return {
      completed: targets.filter(
        ({ targetQuantity, owned }) => owned >= targetQuantity,
      ).length,
      total: targets.length,
    };
  }

  private async assertOwnsObjective(userId: string, objectiveId: number) {
    const objective = await this.prisma.objective.findFirst({
      where: { id: objectiveId, userId },
      select: { id: true },
    });
    if (!objective) throw this.goalNotFound();
  }

  private async assertOwnsBinder(userId: string, binderId: number) {
    const binder = await this.prisma.binder.findFirst({
      where: { id: binderId, userId },
      select: { id: true },
    });
    if (!binder) throw new NotFoundException('Binder not found');
  }

  private async updateStoredCompletion(objectiveId: number) {
    const objective = await this.prisma.objective.findUnique({
      where: { id: objectiveId },
      include: { cards: true },
    });
    if (!objective) throw this.goalNotFound();
    const cards = objective.cards;
    const completed = cards.filter(({ obtained }) => obtained).length;
    await this.prisma.objective.update({
      where: { id: objectiveId },
      data: {
        percentCompletion:
          cards.length === 0 ? 0 : Math.round((completed / cards.length) * 100),
      },
    });
  }

  private goalNotFound() {
    return new NotFoundException({
      code: 'GOAL_NOT_FOUND',
      message: 'Goal not found',
    });
  }
}
