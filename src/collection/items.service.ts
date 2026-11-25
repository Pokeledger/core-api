import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { escapeLike } from '../cards/card-criteria';
import { CARD_WITH_SET, toCardView } from '../cards/card-view';
import {
  cardNotFound,
  itemNotFound,
  MAX_INT4,
  quantityOverflow,
  validationFailed,
} from '../common/api-errors';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { withSerializableRetry } from '../prisma/serializable-retry';
import { recordMovement } from '../history/history-recorder';
import { CatalogVerifier } from './catalog-verifier';
import { CatalogVerifyRateLimiter } from './catalog-verify-rate-limiter';
import type { FinishName } from './finish';
import { itemPhotoContentType, photoUrlOf } from './item-photo';
import { buildItemWhere } from './item-where';
import { sortItems } from './item-sort';
import type {
  CreateItemInput,
  CreateLocalCardInput,
  ItemFilters,
  UpdateItemInput,
} from './item-input.pipes';

export const WITH_CARD = { card: { include: CARD_WITH_SET } } as const;
export const WITHOUT_IMAGE = { imageScanned: true } as const;

type ItemRow = Prisma.ItemGetPayload<{
  include: typeof WITH_CARD;
  omit: typeof WITHOUT_IMAGE;
}>;

// Forme du contrat Android (docs/api/inventory.md) : `id` est un texte opaque, la carte
// porte les noms d'Android. RM-INV-07 : `duplicates` = max(quantite - 1, 0), par carte ET
// finition.
export function toView(row: ItemRow) {
  return {
    id: String(row.id),
    card: toCardView(row.card),
    finish: row.finish,
    quantity: row.quantity,
    duplicates: Math.max(row.quantity - 1, 0),
    photoUrl: photoUrlOf(row.id, row.photoUpdatedAt),
    scanned: row.scanned,
    cover: row.cover,
  };
}

// Evenement `correction` d'une modification (docs/api/history.md). Un changement de
// finition porte la quantite DEPLACEE, positive (fusion comprise : la quantite saisie
// remplace celle de la source) et `previousFinish` ; sinon la variation signee de la
// quantite. Rien ne change (ex. `scanned` seul) : aucun evenement.
function correctionOf(
  before: { cardId: string; finish: FinishName; quantity: number },
  after: { finish: FinishName; quantity: number },
  input: UpdateItemInput,
) {
  const base = { type: 'correction', cardId: before.cardId } as const;
  if (after.finish !== before.finish) {
    return {
      ...base,
      finish: after.finish,
      previousFinish: before.finish,
      quantityDelta: input.quantity ?? before.quantity,
    };
  }
  const quantityDelta = after.quantity - before.quantity;
  return quantityDelta === 0
    ? undefined
    : { ...base, finish: after.finish, quantityDelta };
}

// PostgreSQL refuse un entier 32 bits trop grand : Prisma rend `P2020`, et l'erreur d'origine du
// pilote porte le SQLSTATE `22003` (`meta.driverAdapterError.cause.originalCode`). On lit ces champs,
// jamais le texte du message : une autre erreur ne doit pas devenir un faux `QUANTITY_OVERFLOW`.
const INT4_OUT_OF_RANGE_PRISMA_CODE = 'P2020';
const INT4_OUT_OF_RANGE_SQLSTATE = '22003';

function isInt4Overflow(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { code, meta } = error as {
    code?: unknown;
    meta?: { driverAdapterError?: { cause?: { originalCode?: unknown } } };
  };
  return (
    code === INT4_OUT_OF_RANGE_PRISMA_CODE ||
    meta?.driverAdapterError?.cause?.originalCode === INT4_OUT_OF_RANGE_SQLSTATE
  );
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
    throw validationFailed(`Finish ${finish} does not exist for this card`, [
      { field: 'finish', code: 'NOT_AVAILABLE' },
    ]);
  }
}

@Injectable()
export class ItemsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly verifier: CatalogVerifier,
    private readonly verifyLimiter: CatalogVerifyRateLimiter,
  ) {}

  // RM-INV-06 : cumul atomique ; RM-CAT-14 : carte inconnue -> verification.
  // `created` : 201 pour une nouvelle possession, 200 pour un cumul (contrat Android). Il se lit
  // dans le resultat de l'upsert, qui est atomique : une ligne creee rend exactement la quantite
  // demandee, un cumul rend toujours plus (la ligne existante a au moins 1). Aucune lecture
  // separee, donc aucune course entre deux premiers ajouts simultanes.
  async add(userId: string, input: CreateItemInput) {
    await this.ensureCardUsable(userId, input.cardId, input.finish);
    const row = await this.guardOverflow(() =>
      withSerializableRetry(() => this.addWithHistory(userId, input), {
        retryUniqueConflict: true,
      }),
    );
    return { item: toView(row), created: row.quantity === input.quantity };
  }

  // RM-HIS-03 : le cumul et son evenement sont ecrits dans la meme transaction. Le cumul reste
  // un upsert atomique (isolation par defaut) : plusieurs ajouts simultanes ne se rejouent pas.
  private addWithHistory(userId: string, input: CreateItemInput) {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.upsertItem(tx, userId, input);
      await recordMovement(tx, {
        userId,
        type: 'acquisition',
        cardId: input.cardId,
        finish: input.finish,
        quantityDelta: input.quantity,
        scanned: input.scanned,
      });
      return row;
    });
  }

  // Le total d'une possession tient dans un entier 32 bits : au-dela, 409 et non 500.
  private async guardOverflow<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (isInt4Overflow(error)) throw quantityOverflow();
      throw error;
    }
  }

  // RM-CAT-12 : carte locale, hors API. Elle appartient au compte, n'a ni
  // identifiant fournisseur ni set officiel, et n'est creee que si catalog-sync
  // confirme qu'elle est absente du catalogue (RM-CAT-14). `setId` ne sert qu'a
  // cette verification : la carte creee n'est dans aucun set officiel.
  async addLocal(userId: string, input: CreateLocalCardInput) {
    const existing = await this.findOwnLocalCard(this.prisma, userId, input);
    if (existing) {
      const row = await withSerializableRetry(
        () => this.addWithHistory(userId, this.asItem(existing.id, input)),
        { retryUniqueConflict: true },
      );
      return toView(row);
    }
    // La verification (reseau, 3 s au plus) reste hors transaction.
    await this.assertAbsentFromCatalog(userId, input);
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
          const saved = await this.upsertItem(
            tx,
            userId,
            this.asItem(cardId, input),
          );
          await recordMovement(tx, {
            userId,
            type: 'acquisition',
            cardId,
            finish: input.finish,
            quantityDelta: input.quantity,
            scanned: input.scanned,
          });
          return saved;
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
        name: { equals: escapeLike(input.name), mode: 'insensitive' },
        collectionNumber: input.number,
      },
      select: { id: true },
    });
  }

  // RM-INV-12 : pagine, ordre deterministe, filtres combinables. Les ordres du contrat
  // (total par carte, rarete, extension) ne s'expriment pas en SQL simple : on trie les
  // possessions retenues du compte en memoire, puis on ne charge en entier que la page.
  async list(userId: string, filters: ItemFilters) {
    const where = buildItemWhere(userId, filters);
    const light = await this.prisma.item.findMany({
      where,
      select: {
        id: true,
        finish: true,
        quantity: true,
        card: {
          select: {
            id: true,
            name: true,
            collectionNumber: true,
            rarity: true,
            set: { select: { name: true } },
          },
        },
      },
    });
    const sorted = sortItems(light, filters.sort);
    const start = (filters.page - 1) * filters.pageSize;
    const pageIds = sorted
      .slice(start, start + filters.pageSize)
      .map((item) => item.id);
    const rows =
      pageIds.length === 0
        ? []
        : await this.prisma.item.findMany({
            where: { id: { in: pageIds }, userId },
            include: WITH_CARD,
            omit: WITHOUT_IMAGE,
          });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return {
      items: pageIds.flatMap((id) => {
        const row = byId.get(id);
        return row ? [toView(row)] : [];
      }),
      page: filters.page,
      pageSize: filters.pageSize,
      total: sorted.length,
    };
  }

  async update(userId: string, id: number, input: UpdateItemInput) {
    const row = await withSerializableRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const before = await tx.item.findFirst({ where: { id, userId } });
          if (!before) throw itemNotFound();
          const updated = await this.applyUpdate(tx, userId, before, input);
          const event = correctionOf(before, updated, input);
          if (event) await recordMovement(tx, { userId, ...event });
          return updated;
        },
        { isolationLevel: 'Serializable' },
      ),
    );
    return toView(row);
  }

  async setCover(userId: string, id: number) {
    const row = await withSerializableRetry(
      () =>
        this.prisma.$transaction(
          async (tx) => {
            const item = await tx.item.findFirst({
              where: { id, userId },
              select: { cardId: true },
            });
            if (!item) throw itemNotFound();

            await tx.item.updateMany({
              where: {
                userId,
                cardId: item.cardId,
                id: { not: id },
                cover: true,
              },
              data: { cover: false },
            });
            return tx.item.update({
              where: { id, userId },
              data: { cover: true },
              include: WITH_CARD,
              omit: WITHOUT_IMAGE,
            });
          },
          { isolationLevel: 'Serializable' },
        ),
      { retryUniqueConflict: true },
    );
    return toView(row);
  }

  // Ecrit toujours les octets et leur date ensemble : la date versionne `photoUrl`.
  async updatePhoto(userId: string, id: number, image: Uint8Array) {
    return this.writePhoto(userId, id, {
      imageScanned: new Uint8Array(image),
      photoUpdatedAt: new Date(),
    });
  }

  async getPhoto(userId: string, id: number) {
    const item = await this.prisma.item.findFirst({
      where: { id, userId },
      select: { imageScanned: true },
    });
    if (!item?.imageScanned) throw new NotFoundException('Photo not found');
    const contentType = itemPhotoContentType(item.imageScanned);
    if (!contentType) throw new NotFoundException('Photo not found');
    return { bytes: Buffer.from(item.imageScanned), contentType };
  }

  async removePhoto(userId: string, id: number) {
    return this.writePhoto(userId, id, {
      imageScanned: null,
      photoUpdatedAt: null,
    });
  }

  // Les deux routes rendent la possession complete (contrat Android). `updateMany` filtre par
  // utilisateur : une possession d'autrui donne 0 ligne, donc 404 (jamais P2025 -> 500).
  private async writePhoto(
    userId: string,
    id: number,
    data: {
      imageScanned: Uint8Array<ArrayBuffer> | null;
      photoUpdatedAt: Date | null;
    },
  ) {
    const result = await this.prisma.item.updateMany({
      where: { id, userId },
      data,
    });
    if (result.count === 0) throw itemNotFound();
    const row = await this.prisma.item.findFirst({
      where: { id, userId },
      include: WITH_CARD,
      omit: WITHOUT_IMAGE,
    });
    if (!row) throw itemNotFound();
    return toView(row);
  }

  // RM-INV-09 : les associations aux classeurs partent avec la possession
  // (suppression en cascade) ; le catalogue et les objectifs ne bougent pas.
  // RM-HIS-01 : le retrait et son evenement partent dans la meme transaction. Comme `update`,
  // elle est serialisable : si une modification concurrente passe entre la lecture et la
  // suppression, la transaction est rejouee et l'evenement porte la quantite reellement retiree.
  async remove(userId: string, id: number) {
    await withSerializableRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const item = await tx.item.findFirst({ where: { id, userId } });
          if (!item) throw itemNotFound();
          const result = await tx.item.deleteMany({ where: { id, userId } });
          // Un retrait concurrent est passe avant : rien n'est retire, donc aucun evenement.
          if (result.count === 0) throw itemNotFound();
          await recordMovement(tx, {
            userId,
            type: 'removal',
            cardId: item.cardId,
            finish: item.finish,
            quantityDelta: -item.quantity,
          });
        },
        { isolationLevel: 'Serializable' },
      ),
    );
    return { id: String(id) };
  }

  // `item` est la possession deja lue par l'appelant, dans la meme transaction.
  private async applyUpdate(
    tx: Prisma.TransactionClient,
    userId: string,
    item: Prisma.ItemGetPayload<object>,
    input: UpdateItemInput,
  ): Promise<ItemRow> {
    const finish = input.finish ?? item.finish;
    const quantity = input.quantity ?? item.quantity;
    // « scanned » ne revient jamais a false (comme a l'ajout et a la fusion).
    const scanned = input.scanned || item.scanned;

    if (finish === item.finish) {
      return tx.item.update({
        where: { id: item.id },
        data: { quantity, scanned },
        include: WITH_CARD,
        omit: WITHOUT_IMAGE,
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
        where: { id: item.id },
        data: { finish, quantity, scanned },
        include: WITH_CARD,
        omit: WITHOUT_IMAGE,
      });
    }
    if (item.imageScanned && target.imageScanned) {
      throw new ConflictException(
        'Both items have a photo: remove one before merging',
      );
    }
    // Contrat Android : la quantite saisie REMPLACE celle de la source, puis les deux lignes
    // sont fusionnees (2 holo + 4 reverse, saisie 3 reverse -> 7 reverse). Sans quantite,
    // la source garde sa quantite. Le total doit tenir dans un entier 32 bits.
    if (target.quantity + quantity > MAX_INT4) throw quantityOverflow();
    // La cible garde scanned: true si elle l'avait deja (jamais ecrasee).
    return this.mergeInto(
      tx,
      item.id,
      target.id,
      quantity,
      scanned || target.scanned,
      item.imageScanned,
      item.cover,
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
    imageScanned: Uint8Array<ArrayBuffer> | null,
    sourceWasCover: boolean,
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
    // Delete the source first to release its slot in the unique cover index.
    await tx.item.delete({ where: { id: sourceId } });
    return tx.item.update({
      where: { id: targetId },
      data: {
        quantity: { increment: quantity },
        scanned,
        ...(imageScanned ? { imageScanned, photoUpdatedAt: new Date() } : {}),
        ...(sourceWasCover ? { cover: true } : {}),
      },
      include: WITH_CARD,
      omit: WITHOUT_IMAGE,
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
      omit: WITHOUT_IMAGE,
    });
  }

  private async assertAbsentFromCatalog(
    userId: string,
    input: CreateLocalCardInput,
  ): Promise<void> {
    await this.verifyLimiter.consume(userId);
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
      (await this.findCardRules(cardId)) ??
      (await this.verifyThenFind(userId, cardId));
    // Une carte locale n'est visible que par son proprietaire (RM-CAT-12).
    if (card.ownerId !== null && card.ownerId !== userId) {
      throw cardNotFound('Card not found in catalog');
    }
    if (card.status === 'retired') {
      throw new ConflictException('Card is retired from the catalog');
    }
    assertFinishAvailable(card, finish);
  }

  private async verifyThenFind(
    userId: string,
    cardId: string,
  ): Promise<CatalogCardRules> {
    await this.verifyLimiter.consume(userId);
    const verdict = await this.verifier.verifyCard(cardId);
    if (verdict.status === 'absent') {
      throw cardNotFound('Card not found in catalog');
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
}
