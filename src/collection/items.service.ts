import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { withSerializableRetry } from '../prisma/serializable-retry';
import { CatalogVerifier } from './catalog-verifier';
import type { FinishName } from './finish';
import type {
  CreateItemInput,
  CreateLocalCardInput,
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

const CARD_RULE_FIELDS = {
  id: true,
  ownerId: true,
  status: true,
  hasNormal: true,
  hasHolo: true,
  hasReverse: true,
} as const;

type CatalogCardRules = Prisma.CardGetPayload<{
  select: typeof CARD_RULE_FIELDS;
}>;

// RM-INV-03 / point A18 : `null` = disponibilite inconnue, on accepte ; seul
// un `false` explicite refuse la finition.
function isFinishAvailable(
  card: CatalogCardRules,
  finish: FinishName,
): boolean {
  const flag = {
    normal: card.hasNormal,
    holo: card.hasHolo,
    reverse: card.hasReverse,
  }[finish];
  return flag !== false;
}

function assertFinishAvailable(
  card: CatalogCardRules,
  finish: FinishName,
): void {
  if (!isFinishAvailable(card, finish)) {
    throw new BadRequestException(
      `Finish ${finish} does not exist for this card`,
    );
  }
}

@Injectable()
export class ItemsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly verifier: CatalogVerifier,
  ) {}


private async updateObjectiveCompletion(
  tx: Prisma.TransactionClient,
  userId: string,
  objectiveIds?: number[],
) {
  const objectives = await tx.objective.findMany({
    where: {
      userId,
      ...(objectiveIds
        ? { id: { in: objectiveIds } }
        : {}),
    },
    include: {
      cards: true,
    },
  });

  for (const objective of objectives) {
    const total = objective.cards.length;

    const obtained = objective.cards.filter(
      (card) => card.obtained,
    ).length;

    const percentCompletion =
      total === 0
        ? 0
        : Math.round((obtained / total) * 100);

    await tx.objective.update({
      where: { id: objective.id },
      data: { percentCompletion },
    });
  }
}


  // RM-INV-06 : cumul atomique ; RM-CAT-14 : carte inconnue -> verification.
  
async add(userId: string, input: CreateItemInput) {
  await this.ensureCardUsable(
    userId,
    input.cardId,
    input.finish,
  );

  const row = await withSerializableRetry(
    () =>
      this.prisma.$transaction(
        async (tx) => {
          // Ajouter la carte à la collection.
          const item = await this.upsertItem(
            tx,
            userId,
            input,
          );

          // Retirer la carte du wishlist.
          await tx.wishlist.deleteMany({
            where: {
              userId,
              cardId: input.cardId,
            },
          });

          // Marquer la carte comme obtenue dans tous les Objectives.
          await tx.objectiveCard.updateMany({
            where: {
              cardId: input.cardId,
              objective: {
                userId,
              },
            },
            data: {
              obtained: true,
            },
          });

          // Recalculer les pourcentages des Objectives.
          await this.updateObjectiveCompletion(
            tx,
            userId,
          );

          return item;
        },
        {
          isolationLevel: 'Serializable',
        },
      ),
    { retryUniqueConflict: true },
  );

  return toView(row);
}


  // RM-CAT-12 : carte locale, hors API. Elle appartient au compte, n'a ni
  // identifiant fournisseur ni set officiel, et n'est creee que si catalog-sync
  // confirme qu'elle est absente du catalogue (RM-CAT-14). `setId` ne sert qu'a
  // cette verification : la carte creee n'est dans aucun set officiel.
  async addLocal(userId: string, input: CreateLocalCardInput) {
    const existing = await this.findOwnLocalCard(this.prisma, userId, input);
    
if (existing) {
  const row = await withSerializableRetry(
    () =>
      this.prisma.$transaction(
        async (tx) => {
          const item = await this.upsertItem(
            tx,
            userId,
            this.asItem(existing.id, input),
          );

          await tx.wishlist.deleteMany({
            where: {
              userId,
              cardId: existing.id,
            },
          });

          await tx.objectiveCard.updateMany({
            where: {
              cardId: existing.id,
              objective: { userId },
            },
            data: {
              obtained: true,
            },
          });

          await this.updateObjectiveCompletion(tx, userId);

          return item;
        },
        {
          isolationLevel: 'Serializable',
        },
      ),
    { retryUniqueConflict: true },
  );

  return toView(row);
}

    // La verification (reseau, 3 s au plus) reste hors transaction.
    await this.assertAbsentFromCatalog(input);
    // Le controle est refait dans la transaction serialisable : deux demandes
    // identiques en meme temps ne peuvent pas creer deux cartes (la perdante est
    // rejouee, retrouve la carte et s'y rattache).
    const row = await withSerializableRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const twin = await this.findOwnLocalCard(tx, userId, input);
          const cardId = twin?.id ?? `local-${randomUUID()}`;
          if (!twin) {
            await tx.card.create({
              data: {
                id: cardId,
                ownerId: userId,
                name: input.name,
                collectionNumber: input.number,
              },
            });
          }
          const item = await this.upsertItem(
  tx,
  userId,
  this.asItem(cardId, input),
);

await tx.wishlist.deleteMany({
  where: { userId, cardId },
});

await tx.objectiveCard.updateMany({
  where: {
    cardId,
    objective: { userId },
  },
  data: { obtained: true },
});

await this.updateObjectiveCompletion(tx, userId);

return item;
        },
        { isolationLevel: 'Serializable' },
      ),
    );
    return toView(row);
  }

  private findOwnLocalCard(
    db: Pick<Prisma.TransactionClient, 'card'>,
    userId: string,
    input: CreateLocalCardInput,
  ) {
    return db.card.findFirst({
      where: {
        ownerId: userId,
        name: { equals: input.name, mode: 'insensitive' },
        collectionNumber: input.number,
      },
      select: { id: true },
    });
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
    const card = await tx.card.findUnique({
      where: { id: item.cardId },
      select: CARD_RULE_FIELDS,
    });
    if (card) assertFinishAvailable(card, finish);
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
    // Fusionner ET fixer une quantite est ambigu : une partie du stock
    // disparaitrait sans prevenir (RM-INV-08). Deux appels, un seul sens.
    if (input.quantity !== undefined) {
      throw new BadRequestException(
        'Change the finish alone when the target finish already exists: the rows are merged. Then update the quantity in a second request',
      );
    }
    // La cible garde scanned: true si elle l'avait deja (jamais ecrasee).
    return this.mergeInto(
      tx,
      item.id,
      target.id,
      item.quantity,
      scanned || target.scanned,
    );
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

  private asItem(cardId: string, input: CreateLocalCardInput): CreateItemInput {
    return {
      cardId,
      finish: input.finish,
      quantity: input.quantity,
      scanned: input.scanned,
    };
  }

  // Cumul atomique : INSERT, ou ajout a la quantite de la ligne existante.
  private upsertItem(
    client: Pick<Prisma.TransactionClient, 'item'>,
    userId: string,
    input: CreateItemInput,
  ) {
    return client.item.upsert({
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
        // « scanned » ne se perd jamais : un ajout non scanné ne touche pas la valeur.
        scanned: input.scanned ? true : undefined,
      },
      include: WITH_CARD,
    });
  }

  private async assertAbsentFromCatalog(
    input: CreateLocalCardInput,
  ): Promise<void> {
    const verdict = await this.verifier.verifyCardByCriteria({
      setId: input.setId,
      name: input.name,
      number: input.number,
    });
    if (verdict.status === 'found') {
      throw new ConflictException(
        'This card exists in the catalog: add it by its card id',
      );
    }
    if (verdict.status === 'unavailable') {
      throw new ServiceUnavailableException(
        'Catalog verification is unavailable',
      );
    }
  }

  // RM-CAT-14 : carte absente de la base locale -> verification par catalog-sync.
  // Ensuite : carte retiree, carte locale d'autrui, finition inexistante.
  private async ensureCardUsable(
    userId: string,
    cardId: string,
    finish: FinishName,
  ): Promise<void> {
    const card =
      (await this.findCardRules(cardId)) ?? (await this.verifyThenFind(cardId));
    // Une carte locale n'est visible que par son proprietaire (RM-CAT-12).
    if (card.ownerId !== null && card.ownerId !== userId) {
      throw new NotFoundException('Card not found in catalog');
    }
    if (card.status === 'retired') {
      throw new ConflictException('Card is retired from the catalog');
    }
    assertFinishAvailable(card, finish);
  }

  private async verifyThenFind(cardId: string): Promise<CatalogCardRules> {
    const verdict = await this.verifier.verifyCard(cardId);
    if (verdict.status === 'absent') {
      throw new NotFoundException('Card not found in catalog');
    }
    if (verdict.status !== 'found') {
      throw new ServiceUnavailableException(
        'Catalog verification is unavailable',
      );
    }
    const card = await this.findCardRules(cardId);
    if (!card) {
      throw new ServiceUnavailableException(
        'The card exists, but the local catalog is not up to date yet: retry later',
      );
    }
    return card;
  }

  private findCardRules(cardId: string): Promise<CatalogCardRules | null> {
    return this.prisma.card.findUnique({
      where: { id: cardId },
      select: CARD_RULE_FIELDS,
    });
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
      ...(filters.number === undefined
        ? {}
        : { collectionNumber: insensitive(filters.number) }),
      ...(filters.pokedex === undefined
        ? {}
        : { pokedexNumbers: { has: filters.pokedex } }),
      // RM-CAT-05 : une carte `null` (inconnue) n'est pas comptee comme secrete.
      ...(filters.secret === true ? { isSecret: true } : {}),
      ...(filters.secret === false
        ? { OR: [{ isSecret: false }, { isSecret: null }] }
        : {}),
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
          { card: { collectionNumber: filters.order } },
          { card: { id: filters.order } },
          ...tieBreak,
        ];
    }
  }
}
