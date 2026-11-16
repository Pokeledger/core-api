import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export interface CardSetListItem {
  id: string;
  name: string;
  printedTotal: number;
  supported: boolean;
}

@Injectable()
export class SetsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(): Promise<{ items: CardSetListItem[] }> {
    const sets = await this.prisma.catalogSet.findMany({
      select: { id: true, name: true, total: true },
    });
    sets.sort(
      (a, b) => compareWithoutCase(a.name, b.name) || a.id.localeCompare(b.id),
    );
    return {
      items: sets.map(({ id, name, total }) => ({
        id,
        name,
        printedTotal: total,
        // RM-CAT-09: CatalogSet n'a pas de statut de prise en charge.
        // Toutes les extensions du catalogue local sont exposées comme prises en charge.
        supported: true,
      })),
    };
  }
}

function compareWithoutCase(left: string, right: string): number {
  const a = left.toLocaleLowerCase('en');
  const b = right.toLocaleLowerCase('en');
  return a < b ? -1 : a > b ? 1 : 0;
}
