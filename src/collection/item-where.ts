import { buildCardWhere, type CardCriteria } from '../cards/card-criteria';
import type { Prisma } from '../generated/prisma/client';
import type { FinishName } from './finish';

// La condition de base de données des possessions d'un compte, commune à
// `GET /collection/items`, `GET /collection/sets` et `GET /collection/summary` : les trois
// routes répondent aux mêmes filtres (docs/api/inventory.md) et ne doivent jamais diverger.

const MIN_QUANTITY_FOR_A_DOUBLE = 2;

export interface ItemCriteria extends CardCriteria {
  cardId?: string;
  finish?: FinishName;
  quantity?: number;
  minQuantity?: number;
  doublesOnly?: boolean;
}

export function buildItemWhere(
  userId: string,
  filters: ItemCriteria,
): Prisma.ItemWhereInput {
  const card = buildCardWhere(filters);
  const minQuantity = filters.doublesOnly
    ? Math.max(filters.minQuantity ?? 0, MIN_QUANTITY_FOR_A_DOUBLE)
    : filters.minQuantity;
  // Une quantité exacte et une quantité minimale se combinent : elles portent sur UNE
  // possession (une carte, une finition), jamais sur le total de la carte.
  const quantity: Prisma.IntFilter = {
    ...(filters.quantity === undefined ? {} : { equals: filters.quantity }),
    ...(minQuantity === undefined ? {} : { gte: minQuantity }),
  };
  return {
    userId,
    ...(filters.cardId === undefined ? {} : { cardId: filters.cardId }),
    ...(filters.finish === undefined ? {} : { finish: filters.finish }),
    ...(Object.keys(quantity).length === 0 ? {} : { quantity }),
    ...(Object.keys(card).length === 0 ? {} : { card }),
  };
}
