import { Prisma } from '../generated/prisma/client';

// Une seule devise par reponse (docs/api/valuation-contract.md du frontend). Les prix de
// catalog-sync sont des prix « market » TCGplayer en USD.
export const VALUATION_CURRENCY = 'USD';
const CURRENCY_DIGITS = 2;

export type PossessionRow = {
  id: number;
  cardId: string;
  finish: 'normal' | 'holo' | 'reverse';
  quantity: number;
  card: {
    name: string;
    collectionNumber: string | null;
    set: { name: string } | null;
    prices: {
      finish: string;
      amount: Prisma.Decimal;
      currency: string;
      source: string;
      referencedAt: Date;
      referencedAtIsReadDate: boolean;
    }[];
  };
};

export type ValuedPossession = {
  id: string;
  cardId: string;
  name: string;
  setName?: string;
  number?: string;
  finish: 'normal' | 'holo' | 'reverse';
  quantity: number;
  price?: {
    amount: string;
    source: string;
    referencedAt: string;
    // Vrai : la source ne date pas ce prix, referencedAt est la date ou il a ete lu.
    referencedAtIsReadDate: boolean;
  };
  missingReason?: 'unknown';
};

export type CollectionValuation = {
  currency: string;
  estimatedAt: string;
  total: string | null;
  items: ValuedPossession[];
};

// Instantane complet de la collection. Un prix inconnu n'est jamais zero ; un prix connu de
// zero est valide ; le total est la somme exacte (Decimal) des seules lignes avec prix, et
// null s'il n'y en a aucune. Un prix d'une autre devise, ou date apres l'instant de
// l'estimation, serait refuse par l'application : il est donc donne comme inconnu.
export function toValuation(
  rows: PossessionRow[],
  now: Date,
): CollectionValuation {
  let total = new Prisma.Decimal(0);
  let priced = 0;
  const items = rows.map((row): ValuedPossession => {
    const base = {
      id: String(row.id),
      cardId: row.cardId,
      name: row.card.name,
      ...(row.card.set ? { setName: row.card.set.name } : {}),
      ...(row.card.collectionNumber !== null
        ? { number: row.card.collectionNumber }
        : {}),
      finish: row.finish,
      quantity: row.quantity,
    };
    const price = row.card.prices.find(
      (candidate) =>
        candidate.finish === row.finish &&
        candidate.currency === VALUATION_CURRENCY &&
        candidate.referencedAt.getTime() <= now.getTime(),
    );
    if (!price) return { ...base, missingReason: 'unknown' };
    total = total.plus(price.amount.times(row.quantity));
    priced++;
    return {
      ...base,
      price: {
        amount: price.amount.toFixed(CURRENCY_DIGITS),
        source: price.source,
        referencedAt: price.referencedAt.toISOString(),
        referencedAtIsReadDate: price.referencedAtIsReadDate,
      },
    };
  });
  return {
    currency: VALUATION_CURRENCY,
    estimatedAt: now.toISOString(),
    total: priced === 0 ? null : total.toFixed(CURRENCY_DIGITS),
    items,
  };
}
