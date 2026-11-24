import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { escapeLike } from '../cards/card-criteria';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { withSerializableRetry } from '../prisma/serializable-retry';
import { BINDER_ENTRIES, binderDetail, type BinderSort } from './binder-view';
import { invalidOrder } from './binder-input.pipes';
import type {
  BinderFilters,
  BinderOrderInput,
  CreateBinderInput,
  UpdateBinderInput,
} from './binder-input.pipes';

const binderNotFound = () =>
  new NotFoundException({
    code: 'BINDER_NOT_FOUND',
    message: 'Binder not found',
  });

// Une seule entree par carte et par classeur, toutes finitions (RM-BND-04, 160).
const cardAlreadyInBinder = () =>
  new ConflictException({
    code: 'CARD_ALREADY_IN_BINDER',
    message: 'Card already in binder',
  });

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002';

// Un classeur regroupe des possessions sans jamais toucher a leur quantite
// (RM-BND-03/08/10). Chaque methode recoit l'utilisateur de la session et
// verifie que le classeur lui appartient (RM-SEC-02) : un classeur d'autrui
// repond 404, comme s'il n'existait pas.
@Injectable()
export class BindersService {
  constructor(private readonly prisma: PrismaService) {}

  list(userId: string, filters: BinderFilters = {}) {
    return this.prisma.binder.findMany({
      where: {
        userId,
        ...(filters.name === undefined
          ? {}
          : {
              name: { contains: escapeLike(filters.name), mode: 'insensitive' },
            }),
      },
      orderBy: { id: 'asc' },
    });
  }

  // Avec `cardId`, la liste sert au selecteur de classeurs d'une carte (P2A26E1-188) :
  // tous les classeurs du compte sont rendus, et `possessionIds` ne garde que les
  // possessions de cette carte (vide si le classeur ne la contient pas).
  async listSummaries(userId: string, filters: BinderFilters) {
    const { cardId, name } = filters;
    const matching =
      cardId === undefined ? undefined : { item: { cardId, userId } };
    const binders = await this.prisma.binder.findMany({
      where: {
        userId,
        ...(name === undefined
          ? {}
          : { name: { contains: escapeLike(name), mode: 'insensitive' } }),
      },
      select: {
        id: true,
        name: true,
        color: true,
        revision: true,
        _count: { select: { cards: true } },
        ...(matching === undefined
          ? {}
          : {
              cards: {
                where: matching,
                select: { itemId: true },
                orderBy: { itemId: 'asc' },
              },
            }),
      },
    });
    const alphabetical = new Intl.Collator('en', { sensitivity: 'base' });
    binders.sort((a, b) => alphabetical.compare(a.name, b.name) || a.id - b.id);
    return {
      items: binders.map(({ id, name, color, revision, _count, cards }) => ({
        id: String(id),
        name,
        revision,
        color,
        cardCount: _count.cards,
        possessionIds:
          matching === undefined
            ? []
            : cards.map(({ itemId }) => String(itemId)),
      })),
    };
  }

  readDetail(userId: string, binderId: number, sort: BinderSort) {
    return this.prisma.$transaction(
      (tx) => this.detail(tx, userId, binderId, sort),
      { isolationLevel: 'RepeatableRead' },
    );
  }

  saveOrder(userId: string, binderId: number, input: BinderOrderInput) {
    return withSerializableRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          // L'UPDATE conditionnel verrouille le classeur avant la validation de ses liens.
          const locked = await tx.binder.updateMany({
            where: { id: binderId, userId, revision: input.expectedRevision },
            data: { revision: { increment: 0 } },
          });
          if (!locked.count) {
            await this.assertOwnsBinder(tx, userId, binderId);
            throw new ConflictException({
              statusCode: 409,
              code: 'REVISION_CONFLICT',
              message: 'Binder revision changed',
            });
          }

          const entries = await tx.binderCard.findMany({
            where: { binderId },
            select: { id: true },
          });
          const ids = new Set(input.entryIds);
          if (
            ids.size !== input.entryIds.length ||
            ids.size !== entries.length ||
            entries.some(({ id }) => !ids.has(id))
          )
            throw invalidOrder();

          if (input.entryIds.length === 0) {
            await tx.binder.update({
              where: { id: binderId },
              data: { revision: { increment: 1 } },
            });
          } else {
            // Un seul UPDATE de toutes les positions. Le trigger incrémente la révision une fois.
            const count = await tx.$executeRaw`
            UPDATE collection.binder_cards AS entry
            SET position = (ordered.ordinal - 1)::integer
            FROM jsonb_array_elements_text(${JSON.stringify(input.entryIds)}::jsonb)
                 WITH ORDINALITY AS ordered(id, ordinal)
            WHERE entry."binderId" = ${binderId} AND entry.id = ordered.id::integer
          `;
            if (count !== entries.length) throw invalidOrder();
          }
          return this.detail(tx, userId, binderId, 'custom');
        },
        { isolationLevel: 'Serializable' },
      ),
    );
  }

  private async detail(
    tx: Prisma.TransactionClient,
    userId: string,
    binderId: number,
    sort: BinderSort,
  ) {
    const binder = await tx.binder.findFirst({
      where: { id: binderId, userId },
      include: { cards: BINDER_ENTRIES },
    });
    if (!binder) throw binderNotFound();
    const catalog =
      sort === 'lineage' && binder.cards.length > 0
        ? await tx.card.findMany({
            where: {
              ownerId: null,
              status: 'active',
              supertype: { in: ['Pokemon', 'Pokémon'], mode: 'insensitive' },
              evolvesFrom: { not: null },
            },
            distinct: ['name', 'evolvesFrom'],
            select: { name: true, evolvesFrom: true },
          })
        : [];
    return binderDetail(binder, sort, catalog);
  }

  async findById(userId: string, binderId: number) {
    const binder = await this.prisma.binder.findFirst({
      where: { id: binderId, userId },
    });
    if (!binder) throw binderNotFound();
    return binder;
  }

  create(userId: string, input: CreateBinderInput) {
    return this.prisma.binder.create({
      data: { userId, ...input },
    });
  }

  async update(userId: string, binderId: number, input: UpdateBinderInput) {
    // Meme transaction : la ligne modifiee reste verrouillee jusqu'a la relecture,
    // une suppression concurrente ne peut pas s'intercaler.
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.binder.updateMany({
        where: { id: binderId, userId },
        data: input,
      });
      if (result.count === 0) throw binderNotFound();
      const binder = await tx.binder.findFirst({
        where: { id: binderId, userId },
      });
      if (!binder) throw binderNotFound();
      return binder;
    });
  }

  // RM-BND-02 : les associations partent (cascade), jamais les possessions.
  async remove(userId: string, binderId: number) {
    const result = await this.prisma.binder.deleteMany({
      where: { id: binderId, userId },
    });
    if (result.count === 0) throw binderNotFound();
    return { deleted: true };
  }

  async listItems(userId: string, binderId: number) {
    await this.assertOwnsBinder(this.prisma, userId, binderId);
    return this.prisma.binderCard.findMany({
      where: { binderId },
      include: {
        item: { include: { card: true }, omit: { imageScanned: true } },
      },
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
    });
  }

  // RM-BND-03/04 : lien vers une possession du MEME utilisateur, sans doublon.
  async linkItem(userId: string, binderId: number, itemId: number) {
    try {
      return await this.linkItemOnce(userId, binderId, itemId);
    } catch (error) {
      // Deux demandes simultanees pour deux finitions de la meme carte : la perdante est
      // rejouee (voir `withSerializableRetry`) et trouve alors l'entree de la gagnante (409).
      // Si les reprises s'epuisent sous une contention extreme, le doublon que la base
      // refuse (P2002 sur binderId + cardId) est le meme refus : 409, jamais un 500.
      if (isUniqueViolation(error)) throw cardAlreadyInBinder();
      throw error;
    }
  }

  private linkItemOnce(userId: string, binderId: number, itemId: number) {
    return withSerializableRetry(
      () =>
        this.prisma.$transaction(
          async (tx) => {
            await this.assertOwnsBinder(tx, userId, binderId);
            const item = await tx.item.findFirst({
              where: { id: itemId, userId },
              select: { cardId: true },
            });
            if (!item) throw new NotFoundException('Item not found');

            const existing = await tx.binderCard.findFirst({
              where: { binderId, cardId: item.cardId },
            });
            if (existing) {
              if (existing.itemId === itemId) return existing;
              throw cardAlreadyInBinder();
            }

            const last = await tx.binderCard.aggregate({
              where: { binderId },
              _max: { position: true },
            });
            const position = (last._max.position ?? -1) + 1;
            return tx.binderCard.create({
              data: { binderId, itemId, cardId: item.cardId, position },
            });
          },
          { isolationLevel: 'Serializable' },
        ),
      { retryUniqueConflict: true },
    );
  }

  // RM-BND-05 : ordre manuel persiste.
  async moveItem(
    userId: string,
    binderId: number,
    itemId: number,
    position: number,
  ) {
    await this.assertOwnsBinder(this.prisma, userId, binderId);
    // Une seule requête atomique : si le lien disparaît entre-temps (retrait, suppression du
    // classeur, fusion), count vaut 0 et on répond 404. Un update par id lèverait P2025, donc un 500.
    const result = await this.prisma.binderCard.updateMany({
      where: { binderId, itemId },
      data: { position },
    });
    if (result.count === 0)
      throw new NotFoundException('Item not found in binder');
    const link = await this.prisma.binderCard.findFirst({
      where: { binderId, itemId },
    });
    if (!link) throw new NotFoundException('Item not found in binder');
    return link;
  }

  async unlinkItem(userId: string, binderId: number, itemId: number) {
    await this.assertOwnsBinder(this.prisma, userId, binderId);
    const result = await this.prisma.binderCard.deleteMany({
      where: { binderId, itemId },
    });
    if (result.count === 0)
      throw new NotFoundException('Item not found in binder');
    return { deleted: true };
  }

  private async assertOwnsBinder(
    client: Pick<Prisma.TransactionClient, 'binder'>,
    userId: string,
    binderId: number,
  ): Promise<void> {
    const binder = await client.binder.findFirst({
      where: { id: binderId, userId },
      select: { id: true },
    });
    if (!binder) throw binderNotFound();
  }
}
