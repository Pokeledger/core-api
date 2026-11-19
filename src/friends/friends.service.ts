import { Injectable } from '@nestjs/common';
import { validationFailed } from '../common/api-errors';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { withSerializableRetry } from '../prisma/serializable-retry';
import type { AuthenticatedSession } from '../auth-guard';
import {
  PUBLIC_PROFILE_SELECT,
  toPublicProfile,
  type PublicProfileView,
} from '../social/public-profile';
import { ProfileDirectory } from '../social/profile-directory.service';
import { friendshipKey } from '../social/social-graph.service';
import {
  friendNotFound,
  friendRequestAlreadyExists,
  friendRequestNotFound,
  invalidTransition,
  profileNotFound,
} from './friend-errors';
import { isUuid, type Direction, type Paging } from './friend-input.pipes';
import type { Page } from './people.service';

const REQUEST_SELECT = {
  id: true,
  status: true,
  sender: { select: PUBLIC_PROFILE_SELECT },
  recipient: { select: PUBLIC_PROFILE_SELECT },
} satisfies Prisma.FriendRequestSelect;

type RequestRow = Prisma.FriendRequestGetPayload<{
  select: typeof REQUEST_SELECT;
}>;

export interface FriendRequestView {
  id: string;
  sender: PublicProfileView;
  recipient: PublicProfileView;
  status: 'pending' | 'accepted' | 'rejected';
}

const toRequestView = (row: RequestRow): FriendRequestView => ({
  id: row.id,
  sender: toPublicProfile(row.sender),
  recipient: toPublicProfile(row.recipient),
  status: row.status,
});

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002';

// Demandes d'ami et amities. Chaque methode recoit l'identite de la session ; jamais un
// identifiant de compte pris dans l'URL ou le corps pour agir a la place d'un autre.
@Injectable()
export class FriendsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly directory: ProfileDirectory,
  ) {}

  async send(
    session: AuthenticatedSession,
    recipientId: string,
  ): Promise<FriendRequestView> {
    if (recipientId.toLowerCase() === session.userId) {
      throw validationFailed('You cannot add yourself', [
        { field: 'recipientId', code: 'SELF' },
      ]);
    }
    if (!isUuid(recipientId)) throw profileNotFound();
    const recipient = recipientId.toLowerCase();
    await this.directory.ensure(session);
    try {
      return await withSerializableRetry(
        () =>
          this.prisma.$transaction(
            async (tx) => {
              const found = await tx.profile.findUnique({
                where: { id: recipient },
                select: { id: true },
              });
              if (!found) throw profileNotFound();
              const [friendship, pending] = await Promise.all([
                tx.friendship.findUnique({
                  where: {
                    userLowId_userHighId: friendshipKey(
                      session.userId,
                      recipient,
                    ),
                  },
                  select: { userLowId: true },
                }),
                tx.friendRequest.findFirst({
                  where: {
                    status: 'pending',
                    OR: [
                      { senderId: session.userId, recipientId: recipient },
                      { senderId: recipient, recipientId: session.userId },
                    ],
                  },
                  select: { id: true },
                }),
              ]);
              if (friendship || pending) throw friendRequestAlreadyExists();
              const created = await tx.friendRequest.create({
                data: { senderId: session.userId, recipientId: recipient },
                select: REQUEST_SELECT,
              });
              return toRequestView(created);
            },
            { isolationLevel: 'Serializable' },
          ),
        { retryUniqueConflict: true },
      );
    } catch (error) {
      // Deux demandes simultanees pour la meme paire : la base n'en garde qu'une.
      if (isUniqueViolation(error)) throw friendRequestAlreadyExists();
      throw error;
    }
  }

  // Demandes en attente seulement, les plus recentes d'abord.
  async listRequests(
    userId: string,
    { direction, page, pageSize }: Paging & { direction: Direction },
  ): Promise<Page<FriendRequestView>> {
    const where: Prisma.FriendRequestWhereInput =
      direction === 'incoming'
        ? { recipientId: userId, status: 'pending' }
        : { senderId: userId, status: 'pending' };
    const [rows, total] = await Promise.all([
      this.prisma.friendRequest.findMany({
        where,
        select: REQUEST_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.friendRequest.count({ where }),
    ]);
    return { items: rows.map(toRequestView), page, pageSize, total };
  }

  accept(userId: string, id: string): Promise<FriendRequestView> {
    return this.answer(userId, id, 'accepted');
  }

  reject(userId: string, id: string): Promise<FriendRequestView> {
    return this.answer(userId, id, 'rejected');
  }

  // Le destinataire seul peut repondre (sinon 404, comme une demande inconnue). Accepter cree
  // l'amitie dans la meme transaction ; deux reponses simultanees : une seule passe, l'autre 409.
  private answer(
    userId: string,
    id: string,
    status: 'accepted' | 'rejected',
  ): Promise<FriendRequestView> {
    return withSerializableRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const request = await tx.friendRequest.findFirst({
            where: { id, recipientId: userId },
            select: { senderId: true },
          });
          if (!request) throw friendRequestNotFound();
          const changed = await tx.friendRequest.updateMany({
            where: { id, status: 'pending' },
            data: { status },
          });
          if (changed.count === 0) throw invalidTransition();
          if (status === 'accepted') {
            await tx.friendship.createMany({
              data: friendshipKey(userId, request.senderId),
              skipDuplicates: true,
            });
          }
          const answered = await tx.friendRequest.findUniqueOrThrow({
            where: { id },
            select: REQUEST_SELECT,
          });
          return toRequestView(answered);
        },
        { isolationLevel: 'Serializable' },
      ),
    );
  }

  // Amis par pseudo (minuscules, ordre des octets) puis id.
  async listFriends(
    userId: string,
    { page, pageSize }: Paging,
  ): Promise<Page<PublicProfileView>> {
    const mine = { OR: [{ userLowId: userId }, { userHighId: userId }] };
    const [ids, total] = await Promise.all([
      this.prisma.$queryRaw<{ id: string }[]>`
        SELECT p.id::text AS id FROM collection.profiles p
        WHERE p.id IN (
          SELECT CASE WHEN user_low_id = ${userId}::uuid THEN user_high_id ELSE user_low_id END
          FROM collection.friendships
          WHERE user_low_id = ${userId}::uuid OR user_high_id = ${userId}::uuid)
        ORDER BY lower(p.username) COLLATE "C", p.id
        LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      this.prisma.friendship.count({ where: mine }),
    ]);
    const order = ids.map((row) => row.id);
    const rows =
      order.length === 0
        ? []
        : await this.prisma.profile.findMany({
            where: { id: { in: order } },
            select: PUBLIC_PROFILE_SELECT,
          });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return {
      items: order.flatMap((id) => {
        const row = byId.get(id);
        return row ? [toPublicProfile(row)] : [];
      }),
      page,
      pageSize,
      total,
    };
  }

  // Retirer un ami ne touche ni aux possessions ni aux offres ; les offres privees de l'autre
  // disparaissent des listes du compte parce que la visibilite suit l'amitie.
  async removeFriend(
    userId: string,
    friendId: string,
  ): Promise<{ id: string }> {
    const removed = await this.prisma.friendship.deleteMany({
      where: friendshipKey(userId, friendId),
    });
    if (removed.count === 0) throw friendNotFound();
    return { id: friendId };
  }
}
