import type { Prisma } from '../generated/prisma/client';
import { CARD_WITH_SET, toCardView } from '../cards/card-view';
import { rarityRank } from '../cards/rarity-rank';
import { FINISHES } from '../collection/finish';
import { WITHOUT_IMAGE } from '../collection/items.service';
import { photoUrlOf } from '../collection/item-photo';

export const BINDER_SORTS = [
  'custom',
  'number',
  'lineage',
  'name',
  'set',
  'rarity',
  'finish',
  'pokedex',
] as const;
export type BinderSort = (typeof BINDER_SORTS)[number];

export const BINDER_ENTRIES = {
  include: {
    item: {
      include: { card: { include: CARD_WITH_SET } },
      omit: WITHOUT_IMAGE,
    },
  },
} as const satisfies Prisma.Binder$cardsArgs;

type Entry = Prisma.BinderCardGetPayload<typeof BINDER_ENTRIES>;
type Binder = Prisma.BinderGetPayload<{
  include: { cards: typeof BINDER_ENTRIES };
}>;

const natural = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const alphabetical = new Intl.Collator('en', { sensitivity: 'base' });
const baseName = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/ (?:vmax|vstar|gx|ex|v)$/, '');

type LineageCard = { name: string; evolvesFrom: string | null };

function lineageKeys(entries: Entry[], catalog: LineageCard[]) {
  const parents = new Map<string, string>();
  const known = new Set<string>();
  for (const card of catalog) {
    if (!card.evolvesFrom?.trim()) continue;
    const child = baseName(card.name);
    const parent = baseName(card.evolvesFrom);
    known.add(child);
    known.add(parent);
    // Eevee V -> Eevee VMAX normalizes to eevee -> eevee: same species, not
    // an evolution. Keeping it would look like a cycle and hide the lineage.
    if (child === parent) continue;
    const previous = parents.get(child);
    if (previous === undefined || parent < previous) parents.set(child, parent);
  }

  return new Map(
    entries.map(({ item: { card } }) => {
      const name = baseName(card.name);
      if (
        card.supertype?.toLowerCase() !== 'pokémon' &&
        card.supertype?.toLowerCase() !== 'pokemon'
      )
        return [card.id, undefined] as const;
      if (!known.has(name)) return [card.id, undefined] as const;

      const seen = new Set<string>();
      let root = name;
      let parent = parents.get(root);
      while (parent !== undefined && !seen.has(root)) {
        seen.add(root);
        root = parent;
        parent = parents.get(root);
      }
      return [
        card.id,
        parent === undefined ? { root, stage: seen.size } : undefined,
      ] as const;
    }),
  );
}

function compareNumber(a: Entry, b: Entry) {
  const left = a.item.card;
  const right = b.item.card;
  const leftNumber = left.collectionNumber?.split('/')[0]?.trim() ?? '';
  const rightNumber = right.collectionNumber?.split('/')[0]?.trim() ?? '';
  return (
    Number(!/\d/.test(leftNumber)) - Number(!/\d/.test(rightNumber)) ||
    natural.compare(leftNumber, rightNumber) ||
    alphabetical.compare(left.set?.name ?? '', right.set?.name ?? '') ||
    alphabetical.compare(left.name, right.name) ||
    FINISHES.indexOf(a.item.finish) - FINISHES.indexOf(b.item.finish) ||
    a.id - b.id
  );
}

export function binderDetail(
  binder: Binder,
  sort: BinderSort,
  catalog: LineageCard[] = [],
) {
  const keys = lineageKeys(binder.cards, catalog);
  const sorted = [...binder.cards].sort((a, b) => {
    const left = a.item.card;
    const right = b.item.card;
    switch (sort) {
      case 'custom':
        return a.position - b.position || a.id - b.id;
      case 'number':
        return compareNumber(a, b);
      case 'name':
        return (
          alphabetical.compare(left.name, right.name) || compareNumber(a, b)
        );
      case 'set':
        return (
          Number(left.set === null) - Number(right.set === null) ||
          alphabetical.compare(left.set?.name ?? '', right.set?.name ?? '') ||
          compareNumber(a, b)
        );
      case 'rarity':
        return (
          rarityRank(left.rarity) - rarityRank(right.rarity) ||
          compareNumber(a, b)
        );
      case 'finish':
        return (
          FINISHES.indexOf(a.item.finish) - FINISHES.indexOf(b.item.finish) ||
          compareNumber(a, b)
        );
      case 'pokedex':
        return (
          Math.min(...left.pokedexNumbers) -
            Math.min(...right.pokedexNumbers) || compareNumber(a, b)
        );
      case 'lineage': {
        const x = keys.get(left.id);
        const y = keys.get(right.id);
        return (
          Number(!x) - Number(!y) ||
          alphabetical.compare(x?.root ?? '', y?.root ?? '') ||
          (x?.stage ?? 0) - (y?.stage ?? 0) ||
          compareNumber(a, b)
        );
      }
    }
  });

  return {
    id: String(binder.id),
    name: binder.name,
    color: binder.color,
    revision: binder.revision,
    sort,
    entries: sorted.map(({ id, position, item }) => ({
      id: String(id),
      position: position + 1,
      possession: {
        id: String(item.id),
        card: { ...toCardView(item.card), isSecret: item.card.isSecret },
        finish: item.finish,
        quantity: item.quantity,
        duplicates: Math.max(0, item.quantity - 1),
        photoUrl: photoUrlOf(item.id, item.photoUpdatedAt),
        cover: item.cover,
      },
    })),
    coverage:
      sort === 'lineage'
        ? { known: [...keys.values()].filter(Boolean).length, total: keys.size }
        : null,
  };
}
