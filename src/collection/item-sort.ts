import { FINISHES, type FinishName } from './finish';
import type { ItemSort } from './item-input.pipes';
import { rarityRank } from '../cards/rarity-rank';

// Les ordres de `GET /collection/items` (docs/api/inventory.md). Les possessions d'une
// meme carte restent ensemble et l'ordre est identique d'une page a l'autre : toute egalite
// est departagee par nom, identifiant de carte, finition puis identifiant de possession.

export interface SortableItem {
  id: number;
  finish: FinishName;
  quantity: number;
  card: {
    id: string;
    name: string;
    collectionNumber: string | null;
    rarity: string | null;
    set: { name: string } | null;
  };
}

type Compare = (a: SortableItem, b: SortableItem) => number;

const text = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const lower = (value: string) => value.toLowerCase();

// Valeur numerique des premiers chiffres du numero (`25` avant `133`, `133/165` = 133) ;
// un numero sans chiffres au debut passe a la fin.
export function leadingNumber(collectionNumber: string | null): number {
  const digits = /^\d+/.exec(collectionNumber ?? '');
  return digits ? Number(digits[0]) : Number.POSITIVE_INFINITY;
}

const byNameKeys: Compare = (a, b) =>
  text(lower(a.card.name), lower(b.card.name)) ||
  text(a.card.id, b.card.id) ||
  FINISHES.indexOf(a.finish) - FINISHES.indexOf(b.finish) ||
  a.id - b.id;

// Extension par nom (sans casse), les cartes sans extension a la fin, puis numero.
const bySet: Compare = (a, b) => {
  const setA = a.card.set?.name;
  const setB = b.card.set?.name;
  if (setA === undefined && setB !== undefined) return 1;
  if (setA !== undefined && setB === undefined) return -1;
  const bySetName = text(lower(setA ?? ''), lower(setB ?? ''));
  if (bySetName !== 0) return bySetName;
  const numberA = leadingNumber(a.card.collectionNumber);
  const numberB = leadingNumber(b.card.collectionNumber);
  if (numberA !== numberB) return numberA < numberB ? -1 : 1;
  return byNameKeys(a, b);
};

const byRarity: Compare = (a, b) =>
  rarityRank(a.card.rarity) - rarityRank(b.card.rarity) || byNameKeys(a, b);

// Toutes les finitions d'une carte additionnees (parmi les possessions retenues).
function totalsByCard(items: readonly SortableItem[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const item of items) {
    totals.set(item.card.id, (totals.get(item.card.id) ?? 0) + item.quantity);
  }
  return totals;
}

function byQuantity(
  items: readonly SortableItem[],
  mostFirst: boolean,
): Compare {
  const totals = totalsByCard(items);
  return (a, b) => {
    const totalA = totals.get(a.card.id) ?? 0;
    const totalB = totals.get(b.card.id) ?? 0;
    if (totalA !== totalB) return mostFirst ? totalB - totalA : totalA - totalB;
    return byNameKeys(a, b);
  };
}

export function sortItems<T extends SortableItem>(
  items: readonly T[],
  sort: ItemSort,
): T[] {
  const compare: Compare = {
    name: byNameKeys,
    set: bySet,
    rarity: byRarity,
    quantity: byQuantity(items, true),
    quantity_asc: byQuantity(items, false),
  }[sort];
  return [...items].sort(compare);
}
