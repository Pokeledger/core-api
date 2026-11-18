import { toCardView, type CardRow, type CardView } from '../cards/card-view';
import type { FinishName } from '../collection/finish';

// Forme d'une offre dans les reponses (`OfferDto` du frontend). L'offre est « expurgee » :
// la carte et la finition offertes, jamais la possession, le stock total, la couverture ni
// la photo du proprietaire.
//
// ECART CONNU : `owner` ne porte que l'identifiant. Le profil public (pseudo, nom affiche,
// avatar, visibilite) n'existe pas encore dans Core (ticket P2A26E1-11) et le pseudo vit dans
// Auth, que Core ne lit pas : aucune de ces donnees n'est inventee.

export type OfferStatusName = 'active' | 'withdrawn' | 'unavailable';

export interface OfferRecord {
  id: string;
  quantity: number;
  revision: number;
  status: 'active' | 'withdrawn';
  item: {
    userId: string;
    finish: FinishName;
    quantity: number;
    card: CardRow;
  };
}

export interface OfferView {
  id: string;
  owner: { id: string };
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

export function toOfferView(offer: OfferRecord): OfferView {
  return {
    id: offer.id,
    owner: { id: offer.item.userId },
    offeredCard: {
      card: toCardView(offer.item.card),
      finish: offer.item.finish,
    },
    quantity: offer.quantity,
    status: statusOf(offer),
    revision: offer.revision,
  };
}
