// Forme de `GET /collection/statistics` (`CollectionStatisticsDto` du frontend) et
// calcul a partir des lignes que rend la base. Tout est calcule cote serveur, par
// agregats (RM-STA-05) ; aucun pourcentage n'est calcule ici, donc aucune division
// par zero (RM-STA-04).

// Lignes brutes de la base : les `bigint` de PostgreSQL arrivent en BigInt.
export interface RarityRow {
  rarity: string | null;
  copies: bigint | number;
  distinct_cards: bigint | number;
  references: bigint | number;
  duplicates: bigint | number;
}

export interface SetRow {
  set_id: string;
  set_name: string;
  base_done: bigint | number;
  base_total: bigint | number;
  secret_done: bigint | number;
  secret_total: bigint | number;
}

// Meme forme que la progression des objectifs (`GoalProgressDto`).
export interface SetProgress {
  completed: number;
  total: number;
  acquired: number;
  target: number;
  missing: number;
}

export interface RarityStatistic {
  rarity: string | null;
  copies: number;
  distinctCards: number;
}

export interface SetStatistic {
  setId: string;
  setName: string;
  base: SetProgress;
  secret: SetProgress | null;
}

export interface CollectionStatistics {
  copies: number;
  distinctCards: number;
  references: number;
  duplicates: number;
  byRarity: RarityStatistic[];
  sets: SetStatistic[];
}

// Les quantites tiennent sur 32 bits par possession, leurs sommes sur 64 bits :
// un `number` JavaScript les represente exactement jusqu'a 2^53.
const count = (value: bigint | number): number => Number(value);

// RM-GOL-06 : une carte est atteinte des qu'on en possede un exemplaire ; l'extension
// compte ses cartes distinctes (RM-STA-03), jamais ses exemplaires.
export function setProgress(done: number, total: number): SetProgress {
  return {
    completed: done,
    total,
    acquired: done,
    target: total,
    missing: Math.max(total - done, 0),
  };
}

// Comparaison par unites de code UTF-16, comme `String.compareTo` de Kotlin (l'ordre du
// mock du frontend) ; une rarete absente passe en dernier.
function byRarity(a: RarityStatistic, b: RarityStatistic): number {
  if (a.rarity === null || b.rarity === null) {
    return Number(a.rarity === null) - Number(b.rarity === null);
  }
  return a.rarity < b.rarity ? -1 : a.rarity > b.rarity ? 1 : 0;
}

export function toStatistics(
  rarityRows: readonly RarityRow[],
  setRows: readonly SetRow[],
): CollectionStatistics {
  const rarities = rarityRows
    .map((row) => ({
      rarity: row.rarity,
      copies: count(row.copies),
      distinctCards: count(row.distinct_cards),
      references: count(row.references),
      duplicates: count(row.duplicates),
    }))
    .sort(byRarity);
  const sum = (pick: (row: (typeof rarities)[number]) => number) =>
    rarities.reduce((total, row) => total + pick(row), 0);
  return {
    copies: sum((row) => row.copies),
    // Une carte n'a qu'une rarete : les cartes distinctes des raretes ne se chevauchent pas.
    distinctCards: sum((row) => row.distinctCards),
    references: sum((row) => row.references),
    duplicates: sum((row) => row.duplicates),
    byRarity: rarities.map(({ rarity, copies, distinctCards }) => ({
      rarity,
      copies,
      distinctCards,
    })),
    sets: setRows.map((row) => ({
      setId: row.set_id,
      setName: row.set_name,
      base: setProgress(count(row.base_done), count(row.base_total)),
      // RM-STA-03 : les secretes sont a part ; `null` quand l'extension n'en a aucune.
      secret:
        count(row.secret_total) > 0
          ? setProgress(count(row.secret_done), count(row.secret_total))
          : null,
    })),
  };
}
