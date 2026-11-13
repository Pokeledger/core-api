import { BadRequestException, Injectable } from '@nestjs/common';
import { cardNotFound } from '../common/api-errors';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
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
