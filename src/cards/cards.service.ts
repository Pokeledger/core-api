import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface CardFilters {
  name?: string;
  setId?: string;
  rarity?: string;
  supertype?: string;
  type?: string;
}

@Injectable()
export class CardsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(filters: CardFilters = {}): Promise<{ id: string }[]> {
    const columns = {
      name: Prisma.sql`"name"`,
      setId: Prisma.sql`"setId"`,
      rarity: Prisma.sql`"rarity"`,
      supertype: Prisma.sql`"supertype"`,
    };
    const conditions: Prisma.Sql[] = [];
    for (const field of Object.keys(columns) as (keyof typeof columns)[]) {
      const value = filters[field];
      if (value !== undefined) {
        conditions.push(Prisma.sql`LOWER(${columns[field]}) = LOWER(${value})`);
      }
    }

    const where = conditions.length
      ? Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`
      : Prisma.empty;

    if (filters.type === undefined) {
      if (!conditions.length) {
        return this.prisma.card.findMany({
          select: { id: true },
          orderBy: { id: 'asc' },
        });
      }
      return this.prisma.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "catalog"."cards" ${where} ORDER BY "id" ASC
      `;
    }

    const type = filters.type.toLowerCase();
    const cards = conditions.length
      ? await this.prisma.$queryRaw<{ id: string; types: string[] }[]>`
          SELECT "id", "types" FROM "catalog"."cards" ${where} ORDER BY "id" ASC
        `
      : await this.prisma.card.findMany({
          select: { id: true, types: true },
          orderBy: { id: 'asc' },
        });
    return cards
      .filter((card) =>
        card.types.some((cardType) => cardType.toLowerCase() === type),
      )
      .map(({ id }) => ({ id }));
  }

  async findById(id: string): Promise<{ id: string }> {
    if (!id.trim() || id === '.' || id === '..') {
      throw new BadRequestException('Invalid card ID');
    }

    const card = await this.prisma.card.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!card) {
      throw new NotFoundException('Card not found');
    }
    return card;
  }
}
