import { toCardView, type CardRow, type CardView } from '../cards/card-view';
import type { FinishName } from '../collection/finish';
import type { AuthenticatedSession } from '../auth-guard';
import {
  toPublicProfile,
  type PublicProfileRow,
  type PublicProfileView,
} from '../social/public-profile';

// Forme d'une offre dans les reponses (`OfferDto` du frontend). L'offre est « expurgee » :
// la carte et la finition offertes, jamais la possession, le stock total, la couverture ni
// la photo du proprietaire.

export type OfferStatusName = 'active' | 'withdrawn' | 'unavailable';

export interface OfferRecord {
  id: string;
  quantity: number;
  revision: number;
  status: 'active' | 'withdrawn';
  // Nul pour une ancienne offre creee avant les profils.
  owner: PublicProfileRow | null;
  item: {
    userId: string;
    finish: FinishName;
    quantity: number;
    card: CardRow;
  };
}

export interface OfferView {
  id: string;
  owner: PublicProfileView;
  offeredCard: { card: CardView; finish: FinishName };
  quantity: number;
  status: OfferStatusName;
  revision: number;
}

// `unavailable` : l'offre est active mais le stock a baisse sous la quantite offerte (retrait
// ou modification de la possession). Elle n'est ni supprimee ni corrigee en silence : le
// proprietaire la voit et la remet d'accord avec son stock.
export function statusOf(offer: OfferRecord): OfferStatusName {
  if (offer.status === 'withdrawn') return 'withdrawn';
  return offer.item.quantity < offer.quantity ? 'unavailable' : 'active';
}

// Une ancienne offre n'a pas de profil proprietaire : seul son proprietaire la voit, et son
// profil minimal vient de la session (pseudo Auth, visibilite par defaut `private`, sans avatar).
export function ownerOf(
  offer: OfferRecord,
  session: AuthenticatedSession,
): PublicProfileView {
  if (offer.owner) return toPublicProfile(offer.owner);
  return {
    id: session.userId,
    username: session.username,
    visibility: 'private',
    displayName: session.username,
    avatarUrl: null,
  };
}

export function toOfferView(
  offer: OfferRecord,
  session: AuthenticatedSession,
): OfferView {
  return {
    id: offer.id,
    owner: ownerOf(offer, session),
    offeredCard: {
      card: toCardView(offer.item.card),
      finish: offer.item.finish,
    },
    quantity: offer.quantity,
    status: statusOf(offer),
    revision: offer.revision,
  };
}
