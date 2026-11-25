import { CARD_WITH_SET, toCardView, type CardRow } from '../cards/card-view';
import type { FinishName } from '../collection/finish';
import type { Prisma } from '../generated/prisma/client';
import {
  PUBLIC_PROFILE_SELECT,
  toPublicProfile,
  type PublicProfileRow,
} from '../social/public-profile';

// Forme d'une proposition dans les reponses (`ProposalDto` du frontend). Les cartes proposees
// sont l'instantane `{ card, finish, quantity }` : jamais l'identifiant de la possession
// (`item_id`, reference privee), ni la photo, le stock total ou les classeurs du demandeur.
// Ordre des cartes : par carte puis finition (l'ordre d'envoi n'est pas conserve).

export const PROPOSAL_INCLUDE = {
  requester: { select: PUBLIC_PROFILE_SELECT },
  owner: { select: PUBLIC_PROFILE_SELECT },
  cards: {
    include: { card: { include: CARD_WITH_SET } },
    orderBy: [{ cardId: 'asc' }, { finish: 'asc' }],
  },
} as const satisfies Prisma.TradeProposalInclude;

export interface ProposalRecord {
  id: string;
  offerId: string;
  quantity: number;
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled' | 'completed';
  revision: number;
  requester: PublicProfileRow;
  owner: PublicProfileRow;
  cards: { finish: FinishName; quantity: number; card: CardRow }[];
}

export function toProposalView(proposal: ProposalRecord) {
  return {
    id: proposal.id,
    offerId: proposal.offerId,
    requester: toPublicProfile(proposal.requester),
    owner: toPublicProfile(proposal.owner),
    quantity: proposal.quantity,
    status: proposal.status,
    revision: proposal.revision,
    offeredCards: proposal.cards.map((line) => ({
      card: toCardView(line.card),
      finish: line.finish,
      quantity: line.quantity,
    })),
  };
}

export type ProposalView = ReturnType<typeof toProposalView>;
