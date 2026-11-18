import { Injectable } from '@nestjs/common';
import { CARD_WITH_SET } from '../cards/card-view';
import { itemNotFound, validationFailed } from '../common/api-errors';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { withSerializableRetry } from '../prisma/serializable-retry';
import {
  offerNotFound,
  offerUnavailable,
  revisionConflict,
} from './trade-offer-errors';
import type {
  ChangeOfferInput,
  CreateOfferInput,
  OffersQuery,
} from './trade-offer-input.pipes';
import { toOfferView, type OfferView } from './trade-offer-view';

const OFFER_INCLUDE = {
  item: {
    select: {
      userId: true,
      finish: true,
      quantity: true,
      card: { include: CARD_WITH_SET },
    },
  },
} as const satisfies Prisma.TradeOfferInclude;

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002';

// Les cartes que le compte declare disponibles a l'echange (P2A26E1-163). Chaque methode recoit
// l'utilisateur de la session ; l'offre d'un autre compte est invisible (404). Les quantites
// offertes ne depassent jamais le stock releve au moment de l'ecriture.
@Injectable()
export class TradeOffersService {
  constructor(private readonly prisma: PrismaService) {}

  // Declarer une possession disponible : possession du compte, carte du catalogue (une carte
  // personnelle n'est pas publiable), quantite <= stock, une seule offre active par possession.
  async create(userId: string, input: CreateOfferInput): Promise<OfferView> {
    try {
      return await withSerializableRetry(
        () =>
          this.prisma.$transaction(
            async (tx) => {
              const item = await tx.item.findFirst({
                where: { id: input.itemId, userId },
                select: {
                  id: true,
                  quantity: true,
                  card: { select: { ownerId: true } },
                },
              });
              if (!item) throw itemNotFound();
              if (item.card.ownerId !== null) {
                throw validationFailed('Personal cards cannot be offered', [
                  { field: 'itemId', code: 'LOCAL_CARD_NOT_ALLOWED' },
                ]);
              }
              if (input.quantity > item.quantity) throw offerUnavailable();
              const active = await tx.tradeOffer.findFirst({
                where: { itemId: item.id, status: 'active' },
                select: { id: true },
              });
              if (active) throw offerUnavailable();
              const created = await tx.tradeOffer.create({
                data: { itemId: item.id, quantity: input.quantity },
                include: OFFER_INCLUDE,
              });
              return toOfferView(created);
            },
            { isolationLevel: 'Serializable' },
          ),
        { retryUniqueConflict: true },
      );
    } catch (error) {
      // Deux declarations simultanees de la meme possession : la base n'en garde qu'une.
      if (isUniqueViolation(error)) throw offerUnavailable();
      throw error;
    }
  }

  // Changer la quantite d'une offre active, avec la revision lue (deux telephones).
  change(
    userId: string,
    offerId: string,
    input: ChangeOfferInput,
  ): Promise<OfferView> {
    return withSerializableRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const offer = await tx.tradeOffer.findFirst({
            where: { id: offerId, item: { userId } },
            include: OFFER_INCLUDE,
          });
          if (!offer) throw offerNotFound();
          if (offer.revision !== input.expectedRevision) {
            throw revisionConflict();
          }
          if (
            offer.status !== 'active' ||
            input.quantity > offer.item.quantity
          ) {
            throw offerUnavailable();
          }
          const updated = await tx.tradeOffer.update({
            where: { id: offerId },
            data: { quantity: input.quantity, revision: { increment: 1 } },
            include: OFFER_INCLUDE,
          });
          return toOfferView(updated);
        },
        { isolationLevel: 'Serializable' },
      ),
    );
  }

  // Retirer une offre : elle passe a `withdrawn`, la carte et son stock restent intacts.
  withdraw(
    userId: string,
    offerId: string,
    expectedRevision: number,
  ): Promise<{ id: string }> {
    return withSerializableRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const offer = await tx.tradeOffer.findFirst({
            where: { id: offerId, item: { userId } },
            select: { revision: true, status: true },
          });
          if (!offer || offer.status === 'withdrawn') throw offerNotFound();
          if (offer.revision !== expectedRevision) throw revisionConflict();
          await tx.tradeOffer.update({
            where: { id: offerId },
            data: { status: 'withdrawn', revision: { increment: 1 } },
          });
          return { id: offerId };
        },
        { isolationLevel: 'Serializable' },
      ),
    );
  }

  // Les offres du compte, les plus recentes d'abord (puis par identifiant), sans les retirees.
  async list(userId: string, query: OffersQuery & { ownerId?: string }) {
    if (query.ownerId !== undefined && query.ownerId !== userId) {
      throw validationFailed('Only your own offers can be listed here', [
        { field: 'ownerId', code: 'INVALID' },
      ]);
    }
    const where = {
      status: 'active',
      item: { userId },
    } satisfies Prisma.TradeOfferWhereInput;
    const [offers, total] = await Promise.all([
      this.prisma.tradeOffer.findMany({
        where,
        include: OFFER_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.tradeOffer.count({ where }),
    ]);
    return {
      items: offers.map(toOfferView),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async findById(userId: string, offerId: string): Promise<OfferView> {
    const offer = await this.prisma.tradeOffer.findFirst({
      where: { id: offerId, status: 'active', item: { userId } },
      include: OFFER_INCLUDE,
    });
    if (!offer) throw offerNotFound();
    return toOfferView(offer);
  }
}
