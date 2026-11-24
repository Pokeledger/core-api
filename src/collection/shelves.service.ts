import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { buildItemWhere } from './item-where';
import { sortItems } from './item-sort';
import { toView, WITH_CARD, WITHOUT_IMAGE } from './items.service';
import type { SetsFilters, SummaryFilters } from './shelf-filters.pipe';

// Les deux lectures qui évitent à Android d'agréger toutes les pages de l'inventaire
// (docs/api/inventory.md) : `GET /collection/sets` (une ligne par extension) et
// `GET /collection/summary` (les totaux de tout l'ensemble filtré).

// Une ligne montre les possessions des 10 premières cartes de l'extension.
const SHELF_PREVIEW_CARDS = 10;

const LIGHT_SELECT = {
  id: true,
  finish: true,
  quantity: true,
  card: {
    select: {
      id: true,
      name: true,
      collectionNumber: true,
      rarity: true,
      setId: true,
      set: { select: { name: true } },
    },
  },
} as const;

type LightRow = Prisma.ItemGetPayload<{ select: typeof LIGHT_SELECT }>;

interface Shelf {
  setId: string | null;
  setName: string | null;
  cardCount: number;
  rows: Array<{ id: number; card: { id: string } }>;
}

const lower = (value: string) => value.toLowerCase();
const text = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// Par nom sans égard à la casse, puis `setId`; les cartes personnelles à la fin.
function byShelfName(a: Shelf, b: Shelf): number {
  if (a.setId === null || b.setId === null) {
    return Number(a.setId === null) - Number(b.setId === null);
  }
  return (
    text(lower(a.setName ?? ''), lower(b.setName ?? '')) ||
    text(a.setId, b.setId)
  );
}

@Injectable()
export class ShelvesService {
  constructor(private readonly prisma: PrismaService) {}

  // Totaux de toutes les possessions retenues par les filtres, jamais d'une page. Les doubles
  // se comptent par carte ET par finition : max(quantité - 1, 0) pour chaque possession (Q7).
  async summary(userId: string, filters: SummaryFilters) {
    const rows = await this.prisma.item.findMany({
      where: buildItemWhere(userId, filters),
      select: { cardId: true, quantity: true },
    });
    let copies = 0;
    let duplicates = 0;
    for (const { quantity } of rows) {
      copies += quantity;
      duplicates += Math.max(quantity - 1, 0);
    }
    return {
      copies,
      distinctCards: new Set(rows.map((row) => row.cardId)).size,
      duplicates,
    };
  }

  // Une ligne par extension, paginée PAR EXTENSION. Les filtres réduisent les cartes de chaque
  // ligne : une extension sans carte correspondante n'est pas listée. On trie en mémoire les
  // possessions retenues du compte, puis on ne charge en entier que celles de la page.
  async listSets(userId: string, filters: SetsFilters) {
    const light = await this.prisma.item.findMany({
      where: buildItemWhere(userId, filters),
      select: LIGHT_SELECT,
    });
    const shelves = this.sortShelves(this.groupBySet(light), filters.sort);
    const start = (filters.page - 1) * filters.pageSize;
    const onPage = shelves.slice(start, start + filters.pageSize);
    const ids = onPage.flatMap((shelf) => shelf.rows.map((row) => row.id));
    const full =
      ids.length === 0
        ? []
        : await this.prisma.item.findMany({
            where: { id: { in: ids }, userId },
            include: WITH_CARD,
            omit: WITHOUT_IMAGE,
          });
    const byId = new Map(full.map((row) => [row.id, row]));
    return {
      items: onPage.map((shelf) => ({
        ...(shelf.setId === null ? {} : { setId: shelf.setId }),
        ...(shelf.setName === null ? {} : { setName: shelf.setName }),
        cardCount: shelf.cardCount,
        items: shelf.rows.flatMap(({ id }) => {
          const row = byId.get(id);
          return row ? [toView(row)] : [];
        }),
      })),
      page: filters.page,
      pageSize: filters.pageSize,
      total: shelves.length,
    };
  }

  private groupBySet(light: LightRow[]): Shelf[] {
    const bySet = new Map<string | null, typeof light>();
    for (const row of light) {
      const group = bySet.get(row.card.setId) ?? [];
      group.push(row);
      bySet.set(row.card.setId, group);
    }
    return [...bySet].map(([setId, rows]) => {
      // Par numéro de collection, les finitions d'une carte ensemble ; on garde les
      // possessions des premières cartes seulement.
      const ordered = sortItems(rows, 'set');
      const cards = new Set(ordered.map((row) => row.card.id));
      const shown = new Set([...cards].slice(0, SHELF_PREVIEW_CARDS));
      return {
        setId,
        setName: rows[0]?.card.set?.name ?? null,
        cardCount: cards.size,
        rows: ordered.filter((row) => shown.has(row.card.id)),
      };
    });
  }

  private sortShelves(shelves: Shelf[], sort: SetsFilters['sort']): Shelf[] {
    const compare = {
      name: byShelfName,
      cards: (a: Shelf, b: Shelf) =>
        b.cardCount - a.cardCount || byShelfName(a, b),
      cards_asc: (a: Shelf, b: Shelf) =>
        a.cardCount - b.cardCount || byShelfName(a, b),
    }[sort];
    return [...shelves].sort(compare);
  }
}
