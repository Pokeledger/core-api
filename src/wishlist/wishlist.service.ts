
import {
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import type { CreateWishlistInput } from './wishlist-input.pipe';

@Injectable()
export class WishlistService {
  constructor(private readonly prisma: PrismaService) {}

  async create(userId: string, input: CreateWishlistInput) {
    const card = await this.prisma.card.findFirst({
      where: {
        id: input.cardId,
        OR: [
          { ownerId: null },
          { ownerId: userId },
        ],
      },
      select: { id: true },
    });

    if (!card) {
      throw new NotFoundException('Card not found');
    }

    const existing = await this.prisma.wishlist.findFirst({
      where: {
        userId,
        cardId: input.cardId,
      },
    });

    if (existing) {
      return this.prisma.wishlist.update({
        where: { id: existing.id },
        data: { priority: input.priority },
      });
    }

    return this.prisma.wishlist.create({
      data: {
        userId,
        cardId: input.cardId,
        priority: input.priority,
      },
    });
  }

  async remove(userId: string, id: number) {
    const result = await this.prisma.wishlist.deleteMany({
      where: {
        id,
        userId,
      },
    });

    if (result.count === 0) {
      throw new NotFoundException('Wishlist entry not found');
    }

    return { deleted: true };
  }
}
