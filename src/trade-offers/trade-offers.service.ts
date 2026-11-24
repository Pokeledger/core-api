import { Injectable } from '@nestjs/common';
import type { AuthenticatedSession } from '../auth-guard';
import { CARD_WITH_SET } from '../cards/card-view';
import { itemNotFound, validationFailed } from '../common/api-errors';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { withSerializableRetry } from '../prisma/serializable-retry';
import { ProfileDirectory } from '../social/profile-directory.service';
import { PUBLIC_PROFILE_SELECT } from '../social/public-profile';
import { SocialGraphService } from '../social/social-graph.service';
import { buildOfferFilters } from './trade-offer-criteria';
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
  owner: { select: PUBLIC_PROFILE_SELECT },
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

// Les cartes declarees disponibles a l'echange (P2A26E1-163, 164, 165). Chaque methode recoit
// la session ; creer, changer et retirer restent reserves au proprietaire (une autre offre est
// un 404). Lire (liste, detail) montre les offres actives des profils publics, des amis et
// les siennes. Les quantites offertes ne depassent jamais le stock releve a l'ecriture.
@Injectable()
export class TradeOffersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly social: SocialGraphService,
    private readonly profiles: ProfileDirectory,
  ) {}

  // Declarer une possession disponible : possession du compte, carte du catalogue (une carte
  // personnelle n'est pas publiable), quantite <= stock, une seule offre active par possession.
  async create(
    session: AuthenticatedSession,
    input: CreateOfferInput,
  ): Promise<OfferView> {
    const userId = session.userId;
    // Le proprietaire de l'offre est reference par son profil : on le cree au besoin.
    await this.profiles.ensure(session);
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
                data: {
                  itemId: item.id,
                  ownerId: userId,
                  quantity: input.quantity,
                },
                include: OFFER_INCLUDE,
              });
              return toOfferView(created, session);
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
    session: AuthenticatedSession,
    offerId: string,
    input: ChangeOfferInput,
  ): Promise<OfferView> {
    const userId = session.userId;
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
          return toOfferView(updated, session);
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

  // Offres actives vues du compte : les siennes (y compris `unavailable`, qu'il doit pouvoir
  // corriger) et, pour les autres comptes, celles des profils publics ou des amis dont le stock
  // couvre encore la quantite offerte. Une ancienne offre sans profil n'est vue que de son
  // proprietaire. Prisma ne compare pas deux colonnes de tables differentes : on lit les
  // quantites offertes distinctes (peu nombreuses, jamais une liste d'ids) et on ecrit une
  // branche `stock >= quantite` par valeur.
  private async readableWhere(
    userId: string,
  ): Promise<Prisma.TradeOfferWhereInput[]> {
    const [visible, quantities] = await Promise.all([
      this.social.visibleOffersWhere(userId),
      this.prisma.$queryRaw<{ quantity: number }[]>`
        SELECT DISTINCT quantity FROM collection.trade_offers
        WHERE status = 'active'`,
    ]);
    return [
      { status: 'active' },
      visible,
      {
        OR: [
          { item: { userId } },
          ...quantities.map(({ quantity }) => ({
            quantity,
            item: { quantity: { gte: quantity } },
          })),
        ],
      },
    ];
  }

  // Les plus recentes d'abord (puis par identifiant), filtres combines par ET.
  async list(session: AuthenticatedSession, query: OffersQuery) {
    const where = {
      AND: [
        ...(await this.readableWhere(session.userId)),
        ...buildOfferFilters(query, session.userId),
      ],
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
      items: offers.map((offer) => toOfferView(offer, session)),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  // Une offre non visible du compte (inconnue, retiree, privee, indisponible) est un 404, sauf
  // pour le demandeur et le proprietaire d'une proposition qui la vise (P2A26E1-176) : ils la
  // relisent quel que soit son statut (`withdrawn` et `unavailable` inclus). Elle reste expurgee.
  async findById(
    session: AuthenticatedSession,
    offerId: string,
  ): Promise<OfferView> {
    const userId = session.userId;
    const offer = await this.prisma.tradeOffer.findFirst({
      where: {
        AND: [
          { id: offerId },
          {
            OR: [
              {
                proposals: {
                  some: { OR: [{ requesterId: userId }, { ownerId: userId }] },
                },
              },
              { AND: await this.readableWhere(userId) },
            ],
          },
        ],
      },
      include: OFFER_INCLUDE,
    });
    if (!offer) throw offerNotFound();
    return toOfferView(offer, session);
  }
}
