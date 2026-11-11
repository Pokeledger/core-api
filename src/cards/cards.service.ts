import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  buildCardWhere,
  DEFAULT_PAGE_SIZE,
  type CardCriteria,
  type Pagination,
} from './card-criteria';

export interface CardFilters extends CardCriteria, Partial<Pagination> {
  type?: string;
}

@Injectable()
export class CardsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(
    userId: string,
    filters: CardFilters = {},
  ): Promise<{ id: string }[]> {
    const visible: Prisma.CardWhereInput = {
      OR: [{ ownerId: null }, { ownerId: userId }],
    };
    const criteria = buildCardWhere(filters);
    // `AND` : le critere `secret=false` utilise lui aussi un `OR`.
    const where: Prisma.CardWhereInput =
      Object.keys(criteria).length === 0
        ? visible
        : { AND: [visible, criteria] };
    const pageSize = filters.pageSize ?? DEFAULT_PAGE_SIZE;
    const skip = ((filters.page ?? 1) - 1) * pageSize;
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
