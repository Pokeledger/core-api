import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { escapeLike } from '../cards/card-criteria';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { withSerializableRetry } from '../prisma/serializable-retry';
import type {
  BinderFilters,
  CreateBinderInput,
  UpdateBinderInput,
} from './binder-input.pipes';

// Un classeur regroupe des possessions sans jamais toucher a leur quantite
// (RM-BND-03/08/10). Chaque methode recoit l'utilisateur de la session et
// verifie que le classeur lui appartient (RM-SEC-02) : un classeur d'autrui
// repond 404, comme s'il n'existait pas.
@Injectable()
export class BindersService {
  constructor(private readonly prisma: PrismaService) {}

  list(userId: string, filters: BinderFilters = {}) {
    return this.prisma.binder.findMany({
      where: {
        userId,
        ...(filters.name === undefined
          ? {}
          : {
              name: { contains: escapeLike(filters.name), mode: 'insensitive' },
            }),
      },
      orderBy: { id: 'asc' },
    });
  }

  async findById(userId: string, binderId: number) {
    const binder = await this.prisma.binder.findFirst({
      where: { id: binderId, userId },
    });
    if (!binder) throw new NotFoundException('Binder not found');
    return binder;
  }

  create(userId: string, input: CreateBinderInput) {
    return this.prisma.binder.create({
      data: { userId, ...input },
    });
  }

  async update(userId: string, binderId: number, input: UpdateBinderInput) {
    // Meme transaction : la ligne modifiee reste verrouillee jusqu'a la relecture,
    // une suppression concurrente ne peut pas s'intercaler.
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.binder.updateMany({
        where: { id: binderId, userId },
        data: input,
      });
      if (result.count === 0) throw new NotFoundException('Binder not found');
      const binder = await tx.binder.findFirst({
        where: { id: binderId, userId },
      });
      if (!binder) throw new NotFoundException('Binder not found');
      return binder;
    });
  }

  // RM-BND-02 : les associations partent (cascade), jamais les possessions.
  async remove(userId: string, binderId: number) {
    const result = await this.prisma.binder.deleteMany({
      where: { id: binderId, userId },
    });
    if (result.count === 0) throw new NotFoundException('Binder not found');
    return { deleted: true };
  }

  async listItems(userId: string, binderId: number) {
    await this.assertOwnsBinder(this.prisma, userId, binderId);
    return this.prisma.binderCard.findMany({
      where: { binderId },
      include: {
        item: { include: { card: true }, omit: { imageScanned: true } },
      },
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
    });
  }

  // RM-BND-03/04 : lien vers une possession du MEME utilisateur, sans doublon.
  linkItem(userId: string, binderId: number, itemId: number) {
    return withSerializableRetry(
      () =>
        this.prisma.$transaction(
          async (tx) => {
            await this.assertOwnsBinder(tx, userId, binderId);
            const item = await tx.item.findFirst({
              where: { id: itemId, userId },
              select: { cardId: true },
            });
            if (!item) throw new NotFoundException('Item not found');

            const existing = await tx.binderCard.findFirst({
              where: { binderId, cardId: item.cardId },
            });
            if (existing) {
              if (existing.itemId === itemId) return existing;
              throw new ConflictException({
                code: 'CARD_ALREADY_IN_BINDER',
                message: 'Card already in binder',
              });
            }

            const last = await tx.binderCard.aggregate({
              where: { binderId },
              _max: { position: true },
            });
            const position = (last._max.position ?? -1) + 1;
            return tx.binderCard.create({
              data: { binderId, itemId, cardId: item.cardId, position },
            });
          },
          { isolationLevel: 'Serializable' },
        ),
      { retryUniqueConflict: true },
    );
  }

  // RM-BND-05 : ordre manuel persiste.
  async moveItem(
    userId: string,
    binderId: number,
    itemId: number,
    position: number,
  ) {
    await this.assertOwnsBinder(this.prisma, userId, binderId);
    // Une seule requête atomique : si le lien disparaît entre-temps (retrait, suppression du
    // classeur, fusion), count vaut 0 et on répond 404. Un update par id lèverait P2025, donc un 500.
    const result = await this.prisma.binderCard.updateMany({
      where: { binderId, itemId },
      data: { position },
    });
    if (result.count === 0)
      throw new NotFoundException('Item not found in binder');
    const link = await this.prisma.binderCard.findFirst({
      where: { binderId, itemId },
    });
    if (!link) throw new NotFoundException('Item not found in binder');
    return link;
  }

  async unlinkItem(userId: string, binderId: number, itemId: number) {
    await this.assertOwnsBinder(this.prisma, userId, binderId);
    const result = await this.prisma.binderCard.deleteMany({
      where: { binderId, itemId },
    });
    if (result.count === 0)
      throw new NotFoundException('Item not found in binder');
    return { deleted: true };
  }

  private async assertOwnsBinder(
    client: Pick<Prisma.TransactionClient, 'binder'>,
    userId: string,
    binderId: number,
  ): Promise<void> {
    const binder = await client.binder.findFirst({
      where: { id: binderId, userId },
      select: { id: true },
    });
    if (!binder) throw new NotFoundException('Binder not found');
  }
}
