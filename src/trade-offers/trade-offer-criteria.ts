import { buildCardWhere } from '../cards/card-criteria';
import type { Prisma } from '../generated/prisma/client';
import type { OffersQuery } from './trade-offer-input.pipes';

// Les filtres de `GET /trade-offers`, combines par ET. Les criteres de carte (nom, extension,
// rarete, numero Pokedex national) sont ceux du catalogue. `cardId` est l'identifiant
// fournisseur de la carte, jamais un numero de collection ni un numero Pokedex.
// `matchesMyWishlist` : toute carte cible d'un objectif du compte (tous types d'objectif,
// possedee ou non), comme le mock du frontend.
export function buildOfferFilters(
  query: OffersQuery,
  viewerId: string,
): Prisma.TradeOfferWhereInput[] {
  const card = buildCardWhere({
    name: query.name,
    setId: query.setId,
    rarity: query.rarity,
    nationalPokedexNumber: query.nationalPokedexNumber,
  });
  const filters: Prisma.TradeOfferWhereInput[] = [];
  if (Object.keys(card).length > 0) filters.push({ item: { card } });
  if (query.cardId !== undefined) {
    filters.push({ item: { cardId: query.cardId } });
  }
  if (query.finish !== undefined) {
    filters.push({ item: { finish: query.finish } });
  }
  // Le proprietaire d'une offre est le titulaire de la possession (`owner_id` peut etre nul
  // pour une ancienne offre).
  if (query.ownerId !== undefined) {
    filters.push({ item: { userId: query.ownerId } });
  }
  if (query.matchesMyWishlist) {
    filters.push({
      item: {
        card: { objectiveCards: { some: { objective: { userId: viewerId } } } },
      },
    });
  }
  return filters;
}
