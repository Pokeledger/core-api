import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class CardsService {
  constructor(private readonly prisma: PrismaService) {}

  async findPage(page = 1, pageSize = 20): Promise<{ id: string }[]> {
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
      throw new BadRequestException('Page size must be between 1 and 100');
    }

    const offset = (page - 1) * pageSize;
    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      !Number.isSafeInteger(offset)
    ) {
      throw new BadRequestException('Invalid page number');
    }

    return this.prisma.card.findMany({
      orderBy: { id: 'asc' },
      take: pageSize,
      skip: offset,
    });
  }

  async findById(id: string): Promise<{ id: string }> {
    if (!id.trim() || id === '.' || id === '..') {
      throw new BadRequestException('Invalid card ID');
    }

    const card = await this.prisma.card.findUnique({ where: { id } });
    if (!card) {
      throw new NotFoundException('Card not found');
    }
    return card;
  }
}
