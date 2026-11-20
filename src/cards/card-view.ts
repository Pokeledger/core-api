import type { Prisma } from '../generated/prisma/client';
import { FINISHES, type FinishName } from '../collection/finish';

// Forme d'une carte dans les reponses (docs/api/inventory.md, `CatalogCardDto` du
// frontend) : les noms d'Android, pas ceux des colonnes de `catalog.cards`.

export const CARD_WITH_SET = {
  set: { select: { name: true, total: true } },
} as const satisfies Prisma.CardInclude;

export type CardRow = Prisma.CardGetPayload<{ include: typeof CARD_WITH_SET }>;

export interface CardView {
  id: string;
  name: string;
  setId: string | null;
  setName: string | null;
  number: string | null;
  printedTotal: number | null;
  rarity: string | null;
  supertype: string | null;
  types: string[];
  nationalPokedexNumbers: number[];
  imageSmall: string | null;
  evolvesFrom: string | null;
  availableFinishes: FinishName[];
  isLocal: boolean;
}

// Carte du catalogue (`CatalogCardDto` du frontend) : la carte commune plus `isSecret`
// (true, false, ou null quand le fournisseur ne le dit pas, RM-CAT-05). Les vues
// d'inventaire n'ont pas ce champ ; les classeurs et les objectifs l'ajoutent a leur facon.
export interface CatalogCardView extends CardView {
  isSecret: boolean | null;
}

// RM-INV-03 / point A18 : `null` = disponibilite inconnue, la finition est
// proposee ; seul un `false` explicite la retire. Les trois restent donc offertes
// quand le fournisseur ne dit rien.
export function availableFinishesOf(card: {
  hasNormal: boolean | null;
  hasHolo: boolean | null;
  hasReverse: boolean | null;
}): FinishName[] {
  const flag = {
    normal: card.hasNormal,
    holo: card.hasHolo,
    reverse: card.hasReverse,
  };
  return FINISHES.filter((finish) => flag[finish] !== false);
}

export function toCardView(card: CardRow): CardView {
  return {
    id: card.id,
    name: card.name,
    setId: card.setId,
    setName: card.set?.name ?? null,
    number: card.collectionNumber,
    // RM-CAT-??: `CatalogSet.total` is the supplier's general total and may include secrets.
    // Core has no verified base-only source yet, so do not expose it as printedTotal.
    printedTotal: null,
    rarity: card.rarity,
    supertype: card.supertype,
    types: card.types,
    nationalPokedexNumbers: card.pokedexNumbers,
    imageSmall: card.imageSmall,
    evolvesFrom: card.evolvesFrom,
    availableFinishes: availableFinishesOf(card),
    isLocal: card.ownerId !== null,
  };
}

export function toCatalogCardView(card: CardRow): CatalogCardView {
  return { ...toCardView(card), isSecret: card.isSecret };
}
