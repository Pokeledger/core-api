import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { escapeLike } from './card-criteria';
import type { SetFilters } from './set-filters.pipe';

export interface CardSetListItem {
  id: string;
  name: string;
  printedTotal: number | null;
  /** Supplier total including any secret cards; preserves the original total semantics. */
  total: number;
  /** `YYYY-MM-DD`, ou `null` quand la source n'en donne pas. */
  releaseDate: string | null;
  supported: boolean;
}

@Injectable()
export class SetsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(filters: SetFilters): Promise<{ items: CardSetListItem[] }> {
    const sets = await this.prisma.catalogSet.findMany({
      where: filters.name
        ? { name: { contains: escapeLike(filters.name), mode: 'insensitive' } }
        : {},
      select: { id: true, name: true, total: true, releaseDate: true },
    });
    const items = sets.map(({ id, name, total, releaseDate }) => ({
      id,
      name,
      // Supplier total is not a verified base-only printed total.
      printedTotal: null,
      total,
      releaseDate: releaseDate ? releaseDate.toISOString().slice(0, 10) : null,
      // RM-CAT-09: CatalogSet n'a pas de statut de prise en charge.
      // Toutes les extensions du catalogue local sont exposées comme prises en charge.
      supported: true,
    }));
    items.sort(filters.sort === 'name_asc' ? byName : byRecentDate);
    return { items };
  }
}

type Item = CardSetListItem;

const byName = (a: Item, b: Item): number =>
  compareWithoutCase(a.name, b.name) || compareText(a.id, b.id);

// Dates inconnues a la fin ; a date egale, nom puis id (ordre total et stable).
function byRecentDate(a: Item, b: Item): number {
  if (a.releaseDate !== b.releaseDate) {
    if (a.releaseDate === null) return 1;
    if (b.releaseDate === null) return -1;
    return a.releaseDate < b.releaseDate ? 1 : -1;
  }
  return byName(a, b);
}

const compareText = (a: string, b: string): number => a.localeCompare(b);

function compareWithoutCase(left: string, right: string): number {
  const a = left.toLocaleLowerCase('en');
  const b = right.toLocaleLowerCase('en');
  return a < b ? -1 : a > b ? 1 : 0;
}
