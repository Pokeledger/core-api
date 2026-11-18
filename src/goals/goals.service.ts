import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { CARD_WITH_SET } from '../cards/card-view';
import { goalNotFound, validationFailed } from '../common/api-errors';
import { PrismaService } from '../prisma/prisma.service';
import type {
  CreateGoalInput,
  GoalTargetInput,
  UpdateGoalInput,
} from './goal-input.pipes';
import {
  missingCards,
  ownedByCard,
  sortGoals,
  toGoalDetail,
  toGoalSummary,
  type GoalRecord,
  type GoalSort,
} from './goal-view';

const GOAL_INCLUDE = {
  set: { select: { name: true } },
  cards: { include: { card: { include: CARD_WITH_SET } } },
} as const satisfies Prisma.ObjectiveInclude;

// Carte officielle encore au catalogue dont la nature secrete n'est pas confirmee comme
// vraie : `null` (inconnue) est comptee comme non secrete (RM-GOL-09, RM-CAT-05).
const BASE_SET_CARDS = {
  ownerId: null,
  status: 'active',
  OR: [{ isSecret: false }, { isSecret: null }],
} as const satisfies Prisma.CardWhereInput;

@Injectable()
export class GoalsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string) {
    const goals = await this.goalsOf(userId);
    const owned = await this.ownedCounts(userId, goals);
    return {
      items: sortGoals(goals).map((goal) => toGoalSummary(goal, owned)),
    };
  }

  async missing(userId: string) {
    const goals = await this.goalsOf(userId);
    const owned = await this.ownedCounts(userId, goals);
    return { items: missingCards(goals, owned) };
  }

  async findById(userId: string, goalId: number, sort?: GoalSort) {
    const goal = await this.prisma.objective.findFirst({
      where: { id: goalId, userId },
      include: GOAL_INCLUDE,
    });
    if (!goal) throw goalNotFound();
    const owned = await this.ownedCounts(userId, [goal]);
    return toGoalDetail(goal, owned, sort);
  }

  async create(userId: string, input: CreateGoalInput) {
    const setId = await this.existingSetId(input);
    await this.assertVisibleCards(userId, input.targets);
    const targets = await this.withSetCards(input, setId);
    const goal = await this.prisma.objective.create({
      data: {
        userId,
        name: input.name,
        kind: input.kind,
        setId,
        cards: { create: targets },
      },
      select: { id: true },
    });
    return this.findById(userId, goal.id);
  }

  async update(userId: string, goalId: number, input: UpdateGoalInput) {
    await this.assertVisibleCards(userId, input.targets);
    await this.prisma.$transaction(async (tx) => {
      const renamed = await tx.objective.updateMany({
        where: { id: goalId, userId },
        data: { name: input.name },
      });
      if (renamed.count === 0) throw goalNotFound();
      await tx.objectiveCard.deleteMany({ where: { objectiveId: goalId } });
      await tx.objectiveCard.createMany({
        data: input.targets.map((target) => ({
          objectiveId: goalId,
          ...target,
        })),
      });
    });
    return this.findById(userId, goalId);
  }

  // RM-GOL-04 : supprimer un objectif ne touche ni l'inventaire ni les autres objectifs.
  async remove(userId: string, goalId: number) {
    const removed = await this.prisma.objective.deleteMany({
      where: { id: goalId, userId },
    });
    if (removed.count === 0) throw goalNotFound();
    return { id: String(goalId) };
  }

  private goalsOf(userId: string): Promise<GoalRecord[]> {
    return this.prisma.objective.findMany({
      where: { userId },
      include: GOAL_INCLUDE,
    });
  }

  private async ownedCounts(userId: string, goals: readonly GoalRecord[]) {
    const cardIds = [
      ...new Set(goals.flatMap((goal) => goal.cards.map((t) => t.card.id))),
    ];
    if (cardIds.length === 0) return new Map<string, number>();
    const items = await this.prisma.item.findMany({
      where: { userId, cardId: { in: cardIds } },
      select: { cardId: true, quantity: true },
    });
    return ownedByCard(items);
  }

  private async existingSetId(input: CreateGoalInput) {
    if (input.kind !== 'set' || input.setId === undefined) return undefined;
    const set = await this.prisma.catalogSet.findUnique({
      where: { id: input.setId },
      select: { id: true },
    });
    if (!set) {
      throw validationFailed('Set not found', [
        { field: 'setId', code: 'NOT_FOUND' },
      ]);
    }
    return set.id;
  }

  // Une carte du catalogue, ou une carte locale DU MEME COMPTE (RM-CAT-12).
  private async assertVisibleCards(
    userId: string,
    targets: readonly GoalTargetInput[],
  ) {
    if (targets.length === 0) return;
    const found = await this.prisma.card.findMany({
      where: {
        id: { in: targets.map(({ cardId }) => cardId) },
        OR: [{ ownerId: null }, { ownerId: userId }],
      },
      select: { id: true },
    });
    const visible = new Set(found.map(({ id }) => id));
    const errors = targets.flatMap((target, index) =>
      visible.has(target.cardId)
        ? []
        : [{ field: `targets[${index}].cardId`, code: 'CARD_NOT_FOUND' }],
    );
    if (errors.length > 0) throw validationFailed('Card not found', errors);
  }

  // RM-GOL-02 : un objectif d'extension recoit toutes les cartes du set de base, quantite 1
  // et priorite par defaut ; une entree explicite pour la meme carte remplace cette valeur.
  private async withSetCards(
    input: CreateGoalInput,
    setId: string | undefined,
  ) {
    const cards = new Map<string, GoalTargetInput>();
    if (setId !== undefined) {
      const base = await this.prisma.card.findMany({
        where: { setId, ...BASE_SET_CARDS },
        select: { id: true },
      });
      for (const { id } of base) {
        cards.set(id, {
          cardId: id,
          targetQuantity: 1,
          priority: input.defaultPriority,
        });
      }
    }
    for (const target of input.targets) cards.set(target.cardId, target);
    return [...cards.values()];
  }
}
