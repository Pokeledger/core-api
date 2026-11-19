// Ordre des cartes du catalogue. Prisma ne sait pas trier un numero de collection comme
// un nombre ("2" avant "10") : l'ordre se fait ici, sur les colonnes utiles seulement.

export const CARD_SORTS = ['relevance', 'name_asc'] as const;
export type CardSort = (typeof CARD_SORTS)[number];

export interface SortableCard {
  id: string;
  name: string;
  setId: string | null;
  collectionNumber: string | null;
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// Partie numerique au debut du numero ("4A" -> 4) ; sans chiffres ("TG02"), apres les autres.
function numericPart(number: string): number {
  const digits = /^\d+/.exec(number)?.[0];
  return digits === undefined ? Number.POSITIVE_INFINITY : Number(digits);
}

// Extension, puis numero de collection (nombre d'abord, puis texte), puis identifiant.
// Les cartes personnelles (sans extension) et les numeros absents viennent en dernier.
function compareNatural(a: SortableCard, b: SortableCard): number {
  if (a.setId !== b.setId) {
    if (a.setId === null) return 1;
    if (b.setId === null) return -1;
    return compareText(a.setId, b.setId);
  }
  if (a.collectionNumber !== b.collectionNumber) {
    if (a.collectionNumber === null) return 1;
    if (b.collectionNumber === null) return -1;
    const byNumber =
      numericPart(a.collectionNumber) - numericPart(b.collectionNumber);
    if (byNumber !== 0 && !Number.isNaN(byNumber)) return byNumber;
    const byText = compareText(a.collectionNumber, b.collectionNumber);
    if (byText !== 0) return byText;
  }
  return compareText(a.id, b.id);
}

// Noms compares sans casse ni accent (Flabébé avec Flabebe, Électhor avant Flabebe) ;
// l'identifiant departage les egalites : l'ordre reste total.
const nameCollator = new Intl.Collator('fr', { sensitivity: 'base' });

function compareName(a: SortableCard, b: SortableCard): number {
  return nameCollator.compare(a.name, b.name) || compareText(a.id, b.id);
}

// `relevance` n'a pas de classement propre cote Core : c'est l'ordre naturel.
export function orderCards<T extends SortableCard>(
  cards: readonly T[],
  sort: CardSort | undefined,
): T[] {
  return [...cards].sort(sort === 'name_asc' ? compareName : compareNatural);
}
