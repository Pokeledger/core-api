import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface CardFilters {
  name?: string;
  setId?: string;
  rarity?: string;
  supertype?: string;
  type?: string;
  page?: number;
  pageSize?: number;
}

@Injectable()
export class CardsService {
  constructor(private readonly prisma: PrismaService) {}

  async findSets() {
    const sets = await this.prisma.catalogSet.findMany({
      select: { id: true, name: true, total: true },
      orderBy: { name: 'asc' },
    });
    return {
      items: sets.map((set) => ({
        id: set.id,
        name: set.name,
        printedTotal: set.total,
        supported: true,
      })),
    };
  }

  async findAll(
    userId: string,
    filters: CardFilters = {},
  ): Promise<{ id: string }[]> {
    const where: Prisma.CardWhereInput = {
      OR: [{ ownerId: null }, { ownerId: userId }],
    };
    const pageSize = filters.pageSize ?? 20;
    const skip = ((filters.page ?? 1) - 1) * pageSize;
    for (const field of ['name', 'setId', 'rarity', 'supertype'] as const) {
      const value = filters[field];
      if (value !== undefined) {
        where[field] = {
          // Prisma uses ILIKE for case-insensitive equality on PostgreSQL.
          equals: value.replace(/[\\%_]/g, '\\$&'),
          mode: 'insensitive',
        };
      }
    }
    if (filters.type === undefined) {
      return this.prisma.card.findMany({
        where,
        select: { id: true },
        orderBy: { id: 'asc' },
        skip,
        take: pageSize,
      });
    }

    const type = filters.type.toLowerCase();
    const cards = await this.prisma.card.findMany({
      where,
      select: { id: true, types: true },
      orderBy: { id: 'asc' },
    });
    return cards
      .filter((card) =>
        card.types.some((cardType) => cardType.toLowerCase() === type),
      )
      .slice(skip, skip + pageSize)
      .map(({ id }) => ({ id }));
  }

  async findById(userId: string, id: string) {
    if (!id.trim() || id === '.' || id === '..') {
      throw new BadRequestException('Invalid card ID');
    }

    const card = await this.prisma.card.findUnique({
      where: { id, OR: [{ ownerId: null }, { ownerId: userId }] },
    });
    if (!card) {
      throw new NotFoundException('Card not found');
    }
    return card;
  }
}
