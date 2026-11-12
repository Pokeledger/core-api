import { BadRequestException, Injectable } from '@nestjs/common';
import { cardNotFound } from '../common/api-errors';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { CardMatchInput, CardMatchPage } from './card-match.pipes';
import { CARD_WITH_SET, toCardView, type CardView } from './card-view';
import {
  buildCardWhere,
  DEFAULT_PAGE_SIZE,
  type CardCriteria,
  type Pagination,
} from './card-criteria';

export interface CardFilters extends CardCriteria, Partial<Pagination> {
  type?: string;
}

export interface CardPage {
  items: CardView[];
  page: number;
  pageSize: number;
  total: number;
}

@Injectable()
export class CardsService {
  constructor(private readonly prisma: PrismaService) {}

  async match(
    userId: string,
    input: CardMatchInput,
    pagination: CardMatchPage,
  ): Promise<CardPage> {
    const { page, pageSize } = pagination;
    if (!input.name && input.pokedexNumber === undefined) {
      return { items: [], page, pageSize, total: 0 };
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
      const pattern = `^0*${number}(/[0-9]+)?$`;
      const matches = await this.prisma.$queryRaw<{ id: string }[]>`
        SELECT id FROM catalog.cards
        WHERE status = 'active'
          AND (owner_id IS NULL OR owner_id = ${userId})
          AND collection_number ~ ${pattern}
      `;
      criteria.push({ id: { in: matches.map(({ id }) => id) } });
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
          include: CARD_WITH_SET,
        })
      : [];
    const cardsById = new Map(rows.map((card) => [card.id, card]));
    const items = ids.flatMap((id) => {
      const card = cardsById.get(id);
      return card ? [toCardView(card)] : [];
    });
    return { items, page, pageSize, total: scored.length };
  }

  // Page du catalogue au format du contrat Android : `{ items, page, pageSize, total }`.
  async findAll(userId: string, filters: CardFilters = {}): Promise<CardPage> {
    const visible: Prisma.CardWhereInput = {
      OR: [{ ownerId: null }, { ownerId: userId }],
    };
    const criteria = buildCardWhere(filters);
    // `AND` : le critere `secret=false` utilise lui aussi un `OR`.
    const where: Prisma.CardWhereInput =
      Object.keys(criteria).length === 0
        ? visible
        : { AND: [visible, criteria] };
    const page = filters.page ?? 1;
    const pageSize = filters.pageSize ?? DEFAULT_PAGE_SIZE;
    const skip = (page - 1) * pageSize;

    if (filters.type === undefined) {
      const [total, rows] = await this.prisma.$transaction([
        this.prisma.card.count({ where }),
        this.prisma.card.findMany({
          where,
          include: CARD_WITH_SET,
          orderBy: { id: 'asc' },
          skip,
          take: pageSize,
        }),
      ]);
      return { items: rows.map(toCardView), page, pageSize, total };
    }

    // `type` (type d'energie) est compare sans casse sur un tableau : on filtre les
    // identifiants en memoire, puis on ne charge en entier que la page demandee.
    const type = filters.type.toLowerCase();
    const matching = (
      await this.prisma.card.findMany({
        where,
        select: { id: true, types: true },
        orderBy: { id: 'asc' },
      })
    ).filter((card) =>
      card.types.some((cardType) => cardType.toLowerCase() === type),
    );
    const pageIds = matching.slice(skip, skip + pageSize).map(({ id }) => id);
    const rows =
      pageIds.length === 0
        ? []
        : await this.prisma.card.findMany({
            where: { id: { in: pageIds } },
            include: CARD_WITH_SET,
          });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return {
      items: pageIds.flatMap((id) => {
        const row = byId.get(id);
        return row ? [toCardView(row)] : [];
      }),
      page,
      pageSize,
      total: matching.length,
    };
  }

  async findById(userId: string, id: string): Promise<CardView> {
    if (!id.trim() || id === '.' || id === '..') {
      throw new BadRequestException('Invalid card ID');
    }

    const card = await this.prisma.card.findUnique({
      where: { id, OR: [{ ownerId: null }, { ownerId: userId }] },
      include: CARD_WITH_SET,
    });
    if (!card) throw cardNotFound();
    return toCardView(card);
  }
}
