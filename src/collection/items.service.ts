import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { withSerializableRetry } from '../prisma/serializable-retry';
import { CatalogVerifier } from './catalog-verifier';
import type {
  CreateItemInput,
  ItemFilters,
  UpdateItemInput,
} from './item-input.pipes';

const WITH_CARD = { card: true } as const;
const MIN_QUANTITY_FOR_A_DOUBLE = 2;

type ItemRow = Prisma.ItemGetPayload<{ include: typeof WITH_CARD }>;

// RM-INV-07 : double = max(quantite - 1, 0), par carte ET finition.
function toView(row: ItemRow) {
  return { ...row, doubles: Math.max(row.quantity - 1, 0) };
}

@Injectable()
export class ItemsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly verifier: CatalogVerifier,
  ) {}

  // RM-INV-06 : cumul atomique ; RM-CAT-14 : carte inconnue -> verification.
  async add(userId: string, input: CreateItemInput) {
    await this.ensureCardInCatalog(input.cardId);
    const row = await withSerializableRetry(
      () =>
        this.prisma.item.upsert({
          where: {
            userId_cardId_finish: {
              userId,
              cardId: input.cardId,
              finish: input.finish,
            },
          },
          create: { userId, ...input },
          update: {
            quantity: { increment: input.quantity },
            scanned: input.scanned,
          },
          include: WITH_CARD,
        }),
      { retryUniqueConflict: true },
    );
    return toView(row);
  }

  // RM-INV-12 : pagine, ordre deterministe, filtres combinables.
  async list(userId: string, filters: ItemFilters) {
    const where = this.buildWhere(userId, filters);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.item.count({ where }),
      this.prisma.item.findMany({
        where,
        include: WITH_CARD,
        orderBy: this.buildOrderBy(filters),
        skip: (filters.page - 1) * filters.pageSize,
        take: filters.pageSize,
      }),
    ]);
    return {
      data: rows.map(toView),
      page: filters.page,
      pageSize: filters.pageSize,
      total,
    };
  }

  async update(userId: string, id: number, input: UpdateItemInput) {
    const row = await withSerializableRetry(() =>
      this.prisma.$transaction(
        (tx) => this.applyUpdate(tx, userId, id, input),
        { isolationLevel: 'Serializable' },
      ),
    );
    return toView(row);
  }

  // RM-INV-09 : les associations aux classeurs partent avec la possession
  // (suppression en cascade) ; le catalogue et les objectifs ne bougent pas.
  async remove(userId: string, id: number) {
    const result = await this.prisma.item.deleteMany({ where: { id, userId } });
    if (result.count === 0) throw new NotFoundException('Item not found');
    return { deleted: true };
  }

  private async applyUpdate(
    tx: Prisma.TransactionClient,
    userId: string,
    id: number,
    input: UpdateItemInput,
  ): Promise<ItemRow> {
    const item = await tx.item.findFirst({ where: { id, userId } });
    if (!item) throw new NotFoundException('Item not found');

    const finish = input.finish ?? item.finish;
    const quantity = input.quantity ?? item.quantity;
    const scanned = input.scanned ?? item.scanned;

    if (finish === item.finish) {
      return tx.item.update({
        where: { id },
        data: { quantity, scanned },
        include: WITH_CARD,
      });
    }
    const target = await tx.item.findUnique({
      where: {
        userId_cardId_finish: { userId, cardId: item.cardId, finish },
      },
    });
    if (!target) {
      return tx.item.update({
        where: { id },
        data: { finish, quantity, scanned },
        include: WITH_CARD,
      });
    }
    return this.mergeInto(tx, item.id, target.id, quantity, scanned);
  }

  // RM-INV-08 : fusion, aucune quantite perdue ; les classeurs deja lies a la
  // cible gardent leur lien unique (RM-BND-04).
  private async mergeInto(
    tx: Prisma.TransactionClient,
    sourceId: number,
    targetId: number,
    quantity: number,
    scanned: boolean,
  ): Promise<ItemRow> {
    const sourceLinks = await tx.binderCard.findMany({
      where: { itemId: sourceId },
      select: { id: true, binderId: true },
    });
    const targetLinks = await tx.binderCard.findMany({
      where: { itemId: targetId },
      select: { binderId: true },
    });
    const alreadyLinked = new Set(targetLinks.map((link) => link.binderId));
    const movable = sourceLinks
      .filter((link) => !alreadyLinked.has(link.binderId))
      .map((link) => link.id);
    if (movable.length > 0) {
      await tx.binderCard.updateMany({
        where: { id: { in: movable } },
        data: { itemId: targetId },
      });
    }
    await tx.item.delete({ where: { id: sourceId } });
    return tx.item.update({
      where: { id: targetId },
      data: { quantity: { increment: quantity }, scanned },
      include: WITH_CARD,
    });
  }

  private async ensureCardInCatalog(cardId: string): Promise<void> {
    if (await this.isInLocalCatalog(cardId)) return;
    const verdict = await this.verifier.verifyCard(cardId);
    if (verdict.status === 'absent') {
      throw new NotFoundException('Card not found in catalog');
    }
    if (
      verdict.status === 'unavailable' ||
      !(await this.isInLocalCatalog(cardId))
    ) {
      throw new ServiceUnavailableException(
        'Catalog verification is unavailable',
      );
    }
  }

  private async isInLocalCatalog(cardId: string): Promise<boolean> {
    const card = await this.prisma.card.findUnique({
      where: { id: cardId },
      select: { id: true },
    });
    return card !== null;
  }

  private buildWhere(
    userId: string,
    filters: ItemFilters,
  ): Prisma.ItemWhereInput {
    const insensitive = (value: string) => ({
      equals: value,
      mode: 'insensitive' as const,
    });
    const card: Prisma.CardWhereInput = {
      ...(filters.name === undefined
        ? {}
        : { name: { contains: filters.name, mode: 'insensitive' } }),
      ...(filters.setId === undefined
        ? {}
        : { setId: insensitive(filters.setId) }),
      ...(filters.supertype === undefined
        ? {}
        : { supertype: insensitive(filters.supertype) }),
      ...(filters.rarity === undefined
        ? {}
        : { rarity: insensitive(filters.rarity) }),
    };
    const minQuantity = filters.doublesOnly
      ? Math.max(filters.minQuantity ?? 0, MIN_QUANTITY_FOR_A_DOUBLE)
      : filters.minQuantity;
    return {
      userId,
      ...(filters.finish === undefined ? {} : { finish: filters.finish }),
      ...(minQuantity === undefined ? {} : { quantity: { gte: minQuantity } }),
      ...(Object.keys(card).length === 0 ? {} : { card }),
    };
  }

  // Les egalites sont departagees par carte, finition puis id : l'ordre est
  // identique d'une page a l'autre (RM-HIS-05 / RM-INV-12).
  private buildOrderBy(
    filters: ItemFilters,
  ): Prisma.ItemOrderByWithRelationInput[] {
    const tieBreak: Prisma.ItemOrderByWithRelationInput[] = [
      { finish: 'asc' },
      { id: 'asc' },
    ];
    switch (filters.sort) {
      case 'quantity':
        return [
          { quantity: filters.order },
          { card: { id: 'asc' } },
          ...tieBreak,
        ];
      case 'name':
        return [
          { card: { name: filters.order } },
          { card: { id: 'asc' } },
          ...tieBreak,
        ];
      default:
        return [
          { card: { setId: filters.order } },
          { card: { id: filters.order } },
          ...tieBreak,
        ];
    }
  }
}
