import { Injectable, NotFoundException } from '@nestjs/common';
import { type Pagination } from '../cards/card-criteria';
import { CARD_WITH_SET, toCardView } from '../cards/card-view';
import { itemPhotoContentType } from '../collection/item-photo';
import { profileNotFound } from '../friends/friend-errors';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SocialGraphService } from '../social/social-graph.service';

const binderNotFound = () =>
  new NotFoundException({
    code: 'BINDER_NOT_FOUND',
    message: 'Binder not found',
  });

@Injectable()
export class ProfileVisitsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly graph: SocialGraphService,
  ) {}

  private async requireVisibleProfile(
    tx: Prisma.TransactionClient,
    visitorId: string,
    profileId: string,
  ) {
    const profile = await tx.profile.findUnique({
      where: { id: profileId },
      select: { id: true, visibility: true },
    });
    if (!profile || !(await this.graph.canView(visitorId, profile, tx))) {
      throw profileNotFound();
    }
  }

  listBinders(visitorId: string, profileId: string, pagination: Pagination) {
    const { page, pageSize } = pagination;
    return this.prisma.$transaction(
      async (tx) => {
        await this.requireVisibleProfile(tx, visitorId, profileId);
        const where = { userId: profileId };
        const binders = await tx.binder.findMany({
          where,
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: {
            id: true,
            name: true,
            color: true,
            _count: {
              select: { cards: { where: { item: { userId: profileId } } } },
            },
          },
        });
        return {
          ...pagination,
          total: await tx.binder.count({ where }),
          items: binders.map(({ id, name, color, _count }) => ({
            id: String(id),
            name,
            color,
            cardCount: _count.cards,
          })),
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  readBinder(
    visitorId: string,
    profileId: string,
    binderId: number,
    pagination: Pagination,
  ) {
    const { page, pageSize } = pagination;
    return this.prisma.$transaction(
      async (tx) => {
        await this.requireVisibleProfile(tx, visitorId, profileId);
        const binder = await tx.binder.findFirst({
          where: { id: binderId, userId: profileId },
          select: { id: true, name: true },
        });
        if (!binder) throw binderNotFound();

        const where = { binderId, item: { userId: profileId } };
        const entries = await tx.binderCard.findMany({
          where,
          orderBy: [{ position: 'asc' }, { id: 'asc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: {
            id: true,
            position: true,
            item: {
              select: { finish: true, card: { include: CARD_WITH_SET } },
            },
          },
        });
        const photos = await tx.binderCard.findMany({
          where: {
            id: { in: entries.map(({ id }) => id) },
            item: { userId: profileId, imageScanned: { not: null } },
          },
          select: { id: true },
        });
        const photoIds = new Set(photos.map(({ id }) => id));
        return {
          ...pagination,
          id: String(binder.id),
          name: binder.name,
          total: await tx.binderCard.count({ where }),
          items: entries.map(({ id, position, item }) => ({
            id: String(id),
            position: position + 1,
            card: { ...toCardView(item.card), isSecret: item.card.isSecret },
            finish: item.finish,
            photoUrl: photoIds.has(id)
              ? `profiles/${profileId}/binders/${binderId}/entries/${id}/photo`
              : null,
          })),
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  readPhoto(
    visitorId: string,
    profileId: string,
    binderId: number,
    entryId: number,
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        await this.requireVisibleProfile(tx, visitorId, profileId);
        const entry = await tx.binderCard.findFirst({
          where: {
            id: entryId,
            binder: { id: binderId, userId: profileId },
            item: { userId: profileId },
          },
          select: { item: { select: { imageScanned: true } } },
        });
        const image = entry?.item.imageScanned;
        const contentType = image && itemPhotoContentType(image);
        if (!image || !contentType) {
          throw new NotFoundException({
            code: 'PHOTO_NOT_FOUND',
            message: 'Photo not found',
          });
        }
        return { bytes: Buffer.from(image), contentType };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
}
