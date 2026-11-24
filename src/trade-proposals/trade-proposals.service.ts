import { Injectable } from '@nestjs/common';
import type { AuthenticatedSession } from '../auth-guard';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { withSerializableRetry } from '../prisma/serializable-retry';
import { ProfileDirectory } from '../social/profile-directory.service';
import { SocialGraphService } from '../social/social-graph.service';
import {
  offerNotFound,
  offerUnavailable,
} from '../trade-offers/trade-offer-errors';
import {
  contactNotAvailable,
  invalidTransition,
  ownOffer,
  proposalNotFound,
  revisionConflict,
} from './trade-proposal-errors';
import {
  isUuid,
  type CreateProposalInput,
  type OfferedItemInput,
  type ProposalsQuery,
  type StoredProposalStatus,
} from './trade-proposal-input.pipes';
import {
  PROPOSAL_INCLUDE,
  toProposalView,
  type ProposalView,
} from './trade-proposal-view';

export type ProposalAction = 'accept' | 'reject' | 'cancel';

type Tx = Prisma.TransactionClient;

const SERIALIZABLE = { isolationLevel: 'Serializable' } as const;

// L'etat de l'offre et du stock du proprietaire, relu a l'acceptation.
const TRANSITION_INCLUDE = {
  ...PROPOSAL_INCLUDE,
  offer: {
    select: {
      status: true,
      quantity: true,
      item: {
        select: {
          userId: true,
          quantity: true,
          card: { select: { ownerId: true } },
        },
      },
    },
  },
} as const satisfies Prisma.TradeProposalInclude;

const isForeignKeyViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2003';

// Les propositions d'echange (P2A26E1-166 a 169). Un echange ne modifie JAMAIS les quantites :
// aucune ecriture dans `items`. Seuls le demandeur et le proprietaire voient une proposition ;
// pour tout autre compte elle n'existe pas (404).
@Injectable()
export class TradeProposalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly profiles: ProfileDirectory,
    private readonly graph: SocialGraphService,
  ) {}

  // Proposer d'acheter `quantity` copies d'une offre visible, avec ou sans cartes en retour.
  // Meme ordre de controles que le mock du frontend : corps, cartes proposees, puis offre.
  async create(
    session: AuthenticatedSession,
    input: CreateProposalInput,
  ): Promise<ProposalView> {
    const userId = session.userId;
    await this.profiles.ensure(session);
    const visible = await this.graph.visibleOffersWhere(userId);
    try {
      return await withSerializableRetry(() =>
        this.prisma.$transaction(async (tx) => {
          const offered = await this.checkOfferedItems(
            tx,
            userId,
            input.offeredItems,
          );
          const offer = isUuid(input.offerId)
            ? await tx.tradeOffer.findFirst({
                where: { AND: [{ id: input.offerId }, visible] },
                select: {
                  id: true,
                  ownerId: true,
                  status: true,
                  quantity: true,
                  item: {
                    select: {
                      userId: true,
                      quantity: true,
                      card: { select: { ownerId: true } },
                    },
                  },
                },
              })
            : null;
          if (!offer) throw offerNotFound();
          if (offer.item.userId === userId) throw ownOffer();
          if (!offer.ownerId) throw offerNotFound();
          if (
            offer.status !== 'active' ||
            input.quantity > offer.quantity ||
            input.quantity > offer.item.quantity ||
            offer.item.card.ownerId !== null
          ) {
            throw offerUnavailable();
          }
          const created = await tx.tradeProposal.create({
            data: {
              offerId: offer.id,
              requesterId: userId,
              ownerId: offer.ownerId,
              quantity: input.quantity,
              cards: { create: offered },
            },
            include: PROPOSAL_INCLUDE,
          });
          return toProposalView(created);
        }, SERIALIZABLE),
      );
    } catch (error) {
      // Offre ou profil supprime entre la lecture et l'ecriture.
      if (isForeignKeyViolation(error)) throw offerNotFound();
      throw error;
    }
  }

  // Les possessions du DEMANDEUR : connues, du catalogue (pas de carte personnelle), quantite
  // <= stock. Sinon 409 OFFER_UNAVAILABLE (comme le mock). Garde l'identite privee (`itemId`)
  // et l'instantane (carte, finition, quantite).
  private async checkOfferedItems(
    tx: Tx,
    userId: string,
    wanted: OfferedItemInput[],
  ) {
    if (wanted.length === 0) return [];
    const ids = wanted.flatMap((item) =>
      item.itemId === null ? [] : [item.itemId],
    );
    const owned = await tx.item.findMany({
      where: { id: { in: ids }, userId },
      select: {
        id: true,
        cardId: true,
        finish: true,
        quantity: true,
        card: { select: { ownerId: true } },
      },
    });
    return wanted.map((item) => {
      const stock = owned.find((row) => row.id === item.itemId);
      if (
        !stock ||
        stock.card.ownerId !== null ||
        item.quantity > stock.quantity
      ) {
        throw offerUnavailable();
      }
      return {
        itemId: stock.id,
        cardId: stock.cardId,
        finish: stock.finish,
        quantity: item.quantity,
      };
    });
  }

  // Recues (compte = proprietaire) ou envoyees (compte = demandeur), les plus recentes d'abord.
  async list(userId: string, query: ProposalsQuery) {
    const empty = {
      items: [],
      page: query.page,
      pageSize: query.pageSize,
      total: 0,
    };
    // `completed` existe dans l'application, pas encore dans Core (aucune route de
    // confirmation) : aucune proposition n'a cet etat.
    if (query.status === 'completed') return empty;
    const where = {
      ...(query.direction === 'incoming'
        ? { ownerId: userId }
        : { requesterId: userId }),
      ...(query.status ? { status: query.status } : {}),
    } satisfies Prisma.TradeProposalWhereInput;
    const [rows, total] = await Promise.all([
      this.prisma.tradeProposal.findMany({
        where,
        include: PROPOSAL_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.tradeProposal.count({ where }),
    ]);
    return {
      items: rows.map(toProposalView),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async findById(userId: string, proposalId: string): Promise<ProposalView> {
    const row = await this.prisma.tradeProposal.findFirst({
      where: participating(proposalId, userId),
      include: PROPOSAL_INCLUDE,
    });
    if (!row) throw proposalNotFound();
    return toProposalView(row);
  }

  // Accepter, refuser ou annuler. Controles dans l'ordre du mock : participant (404), revision
  // (409), transition permise (409), puis, a l'acceptation, offre et stocks relus (409).
  transition(
    userId: string,
    proposalId: string,
    action: ProposalAction,
    expectedRevision: number,
  ): Promise<ProposalView> {
    return withSerializableRetry(() =>
      this.prisma.$transaction(async (tx) => {
        const proposal = await tx.tradeProposal.findFirst({
          where: participating(proposalId, userId),
          include: TRANSITION_INCLUDE,
        });
        if (!proposal) throw proposalNotFound();
        if (proposal.revision !== expectedRevision) throw revisionConflict();
        const next = nextStatus(
          action,
          proposal.ownerId === userId,
          proposal.status,
        );
        if (!next) throw invalidTransition();
        if (next === 'accepted' && !(await this.stillOffered(tx, proposal))) {
          throw offerUnavailable();
        }
        const changed = await tx.tradeProposal.update({
          where: { id: proposalId },
          data: { status: next, revision: { increment: 1 } },
          include: PROPOSAL_INCLUDE,
        });
        return toProposalView(changed);
      }, SERIALIZABLE),
    );
  }

  // A l'acceptation : l'offre est active, le proprietaire a toujours les copies, et chaque
  // carte proposee est toujours une possession du demandeur (identite, carte, finition,
  // quantite). Rien n'est ecrit.
  private async stillOffered(
    tx: Tx,
    proposal: Prisma.TradeProposalGetPayload<{
      include: typeof TRANSITION_INCLUDE;
    }>,
  ): Promise<boolean> {
    const { offer } = proposal;
    const ownerStillHolds =
      offer.status === 'active' &&
      offer.item.userId === proposal.ownerId &&
      offer.item.card.ownerId === null &&
      proposal.quantity <= offer.quantity &&
      proposal.quantity <= offer.item.quantity;
    if (!ownerStillHolds) return false;
    if (proposal.cards.length === 0) return true;
    const owned = await tx.item.findMany({
      where: {
        id: { in: proposal.cards.map((line) => line.itemId) },
        userId: proposal.requesterId,
      },
      select: { id: true, cardId: true, finish: true, quantity: true },
    });
    return proposal.cards.every((line) =>
      owned.some(
        (row) =>
          row.id === line.itemId &&
          row.cardId === line.cardId &&
          row.finish === line.finish &&
          row.quantity >= line.quantity,
      ),
    );
  }

  // Les deux participants, depuis leurs profils de Core : jamais de courriel ni de donnee de
  // `auth.users`. Seulement une fois acceptee (annulee ou en attente : 403).
  async contact(userId: string, proposalId: string) {
    const row = await this.prisma.tradeProposal.findFirst({
      where: participating(proposalId, userId),
      select: {
        status: true,
        requester: {
          select: { id: true, username: true, contactMessage: true },
        },
        owner: { select: { id: true, username: true, contactMessage: true } },
      },
    });
    if (!row) throw proposalNotFound();
    if (row.status !== 'accepted') throw contactNotAvailable();
    return {
      participants: [row.requester, row.owner].map((profile) => ({
        profileId: profile.id,
        username: profile.username,
        contactMessage: profile.contactMessage,
      })),
    };
  }
}

const participating = (id: string, userId: string) =>
  ({
    id,
    OR: [{ requesterId: userId }, { ownerId: userId }],
  }) satisfies Prisma.TradeProposalWhereInput;

// Accepter/refuser : proprietaire, en attente. Annuler : demandeur en attente, ou l'un ou
// l'autre une fois acceptee.
function nextStatus(
  action: ProposalAction,
  isOwner: boolean,
  status: StoredProposalStatus,
): StoredProposalStatus | null {
  if (action === 'accept' && isOwner && status === 'pending') return 'accepted';
  if (action === 'reject' && isOwner && status === 'pending') return 'rejected';
  if (action === 'cancel' && !isOwner && status === 'pending')
    return 'cancelled';
  if (action === 'cancel' && status === 'accepted') return 'cancelled';
  return null;
}
