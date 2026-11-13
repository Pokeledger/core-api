// Classement des raretes pour `sort=rarity` : les plus rares d'abord (docs/api/inventory.md :
// « ordre du fournisseur, a confirmer »). Les noms sont ceux de `catalog.cards.rarity`
// (Cardex). Une rarete absente, `None` ou inconnue passe en dernier. A CONFIRMER avec le
// client avant de la figer : c'est une liste fixe, pas une regle du fournisseur.
const RARITIES_RAREST_FIRST = [
  'Rare Secret',
  'Rare Rainbow',
  'Hyper Rare',
  'Special Illustration Rare',
  'Illustration Rare',
  'Ultra Rare',
  'Rare Ultra',
  'Rare Holo VMAX',
  'Rare Holo VSTAR',
  'Rare Holo GX',
  'Rare Holo V',
  'Rare Holo EX',
  'Rare Prime',
  'LEGEND',
  'Rare BREAK',
  'Rare Holo LV.X',
  'Rare Shining',
  'Rare ACE',
  'Rare Holo Star',
  'Rare Holo',
  'Rare',
  'Promo',
  'Uncommon',
  'Common',
] as const;

const RANK = new Map<string, number>(
  RARITIES_RAREST_FIRST.map((rarity, index) => [rarity.toLowerCase(), index]),
);

export const UNKNOWN_RARITY_RANK = RARITIES_RAREST_FIRST.length;

// Plus le rang est petit, plus la carte est rare.
export function rarityRank(rarity: string | null): number {
  if (rarity === null) return UNKNOWN_RARITY_RANK;
  return RANK.get(rarity.trim().toLowerCase()) ?? UNKNOWN_RARITY_RANK;
}
