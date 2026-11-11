import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { CardMatchInput, CardMatchPage } from './card-match.pipes';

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

  async match(
    userId: string,
    input: CardMatchInput,
    pagination: CardMatchPage,
  ) {
    const { page, pageSize } = pagination;
    if (!input.name && input.pokedexNumber === undefined) {
      return { data: [], page, pageSize, total: 0 };
    }

    const name = input.name?.toLowerCase();
    const [number, printedTotal] = input.collectorNumber
      ? input.collectorNumber
          .split('/')
          .map((part) => part.replace(/^0+(?=\d)/, ''))
      : [];
    const offset = (page - 1) * pageSize;
    const criteria: Prisma.CardWhereInput[] = [];
    if (input.name) {
      criteria.push({
        name: {
          contains: input.name.replace(/[\\%_]/g, '\\$&'),
          mode: 'insensitive',
        },
      });
    }
    if (input.pokedexNumber !== undefined) {
      criteria.push({ pokedexNumbers: { has: input.pokedexNumber } });
    }
    if (number !== undefined) {
      criteria.push({ collectionNumber: { contains: number } });
    }

    const candidates = await this.prisma.card.findMany({
      where: {
        status: 'active',
        AND: [
          { OR: [{ ownerId: null }, { ownerId: userId }] },
          { OR: criteria },
        ],
      },
      select: {
        id: true,
        name: true,
        pokedexNumbers: true,
        collectionNumber: true,
        set: { select: { total: true } },
      },
    });
    const scored = candidates.flatMap((card) => {
      const parts = card.collectionNumber?.match(/^([0-9]+)(?:\/([0-9]+))?$/);
      const normalizedNumber = parts?.[1].replace(/^0+(?=\d)/, '');
      const normalizedTotal = parts?.[2]?.replace(/^0+(?=\d)/, '');
      const numberMatch = number !== undefined && normalizedNumber === number;
      const dexMatch =
        input.pokedexNumber !== undefined &&
        card.pokedexNumbers.includes(input.pokedexNumber);
      const cardName = card.name.toLowerCase();
      const nameMatch = name !== undefined && cardName.includes(name);
      if (!dexMatch && !numberMatch && !nameMatch) return [];
      return [
        {
          id: card.id,
          score: [
            dexMatch,
            numberMatch &&
              normalizedTotal !== undefined &&
              normalizedTotal === printedTotal,
            numberMatch &&
              normalizedTotal === undefined &&
              card.set != null &&
              String(card.set.total) === printedTotal,
            numberMatch,
            name !== undefined && cardName === name,
            nameMatch,
          ],
        },
      ];
    });
    scored.sort((a, b) => {
      for (let i = 0; i < a.score.length; i++) {
        const difference = Number(b.score[i]) - Number(a.score[i]);
        if (difference) return difference;
      }
      return Buffer.compare(Buffer.from(a.id), Buffer.from(b.id));
    });
    const ids = scored.slice(offset, offset + pageSize).map(({ id }) => id);
    const rows = ids.length
      ? await this.prisma.card.findMany({
          where: {
            id: { in: ids },
            status: 'active',
            OR: [{ ownerId: null }, { ownerId: userId }],
          },
        })
      : [];
    const cardsById = new Map(rows.map((card) => [card.id, card]));
    const data = ids.flatMap((id) => {
      const card = cardsById.get(id);
      return card ? [card] : [];
    });
    return { data, page, pageSize, total: scored.length };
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
