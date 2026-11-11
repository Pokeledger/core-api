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

    const name = input.name ?? null;
    const pokedex = input.pokedexNumber ?? null;
    const [number, printedTotal] = input.collectorNumber
      ? input.collectorNumber
          .split('/')
          .map((part) => part.replace(/^0+(?=\d)/, ''))
      : [null, null];
    const offset = (page - 1) * pageSize;
    const [result] = await this.prisma.$queryRaw<
      { ids: string[]; total: bigint }[]
    >`
      WITH scored AS (
        SELECT c.id,
          COALESCE(${pokedex}::int = ANY(c.pokedex_numbers), false) AS dex_match,
          COALESCE(${number}::text IS NOT NULL
            AND c.collection_number ~ '^[0-9]+(/[0-9]+)?$'
            AND COALESCE(NULLIF(ltrim(split_part(c.collection_number, '/', 1), '0'), ''), '0') = ${number}::text,
            false) AS number_match,
          COALESCE(${printedTotal}::text IS NOT NULL
            AND c.collection_number ~ '^[0-9]+/[0-9]+$'
            AND COALESCE(NULLIF(ltrim(split_part(c.collection_number, '/', 1), '0'), ''), '0') = ${number}::text
            AND COALESCE(NULLIF(ltrim(split_part(c.collection_number, '/', 2), '0'), ''), '0') = ${printedTotal}::text,
            false) AS full_number_match,
          COALESCE(${printedTotal}::text IS NOT NULL
            AND c.collection_number ~ '^[0-9]+$'
            AND COALESCE(NULLIF(ltrim(c.collection_number, '0'), ''), '0') = ${number}::text
            AND s.total::text = ${printedTotal}::text,
            false) AS set_number_match,
          COALESCE(strpos(lower(c.name), lower(${name}::text)) > 0, false) AS name_match,
          COALESCE(lower(c.name) = lower(${name}::text), false) AS exact_name
        FROM catalog.cards c
        LEFT JOIN catalog.sets s ON s.id = c."setId"
        WHERE (c.owner_id IS NULL OR c.owner_id = ${userId}::text)
          AND c.status = 'active'
      ),
      candidates AS (
        SELECT * FROM scored WHERE dex_match OR number_match OR name_match
      )
      SELECT
        ARRAY(SELECT id FROM candidates
          ORDER BY dex_match DESC, full_number_match DESC, set_number_match DESC,
            number_match DESC, exact_name DESC, name_match DESC, id COLLATE "C"
          LIMIT ${pageSize} OFFSET ${offset}) AS ids,
        (SELECT count(*) FROM candidates) AS total
    `;
    const rows = result.ids.length
      ? await this.prisma.card.findMany({
          where: {
            id: { in: result.ids },
            status: 'active',
            OR: [{ ownerId: null }, { ownerId: userId }],
          },
        })
      : [];
    const cardsById = new Map(rows.map((card) => [card.id, card]));
    const data = result.ids.flatMap((id) => {
      const card = cardsById.get(id);
      return card ? [card] : [];
    });
    return { data, page, pageSize, total: Number(result.total) };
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
