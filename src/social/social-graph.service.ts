import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type Relationship = 'none' | 'friend' | 'incoming' | 'outgoing';

// Une amitie est une ligne ordonnee (la plus petite identite d'abord).
export function friendshipKey(a: string, b: string) {
  return a < b
    ? { userLowId: a, userHighId: b }
    : { userLowId: b, userHighId: a };
}

// Qui voit quoi : un profil public est vu de tout compte connecte ; un profil prive de ses
// amis seulement ; chacun voit toujours le sien. Les offres suivent la visibilite de leur
// proprietaire.
@Injectable()
export class SocialGraphService {
  constructor(private readonly prisma: PrismaService) {}

  async friendIds(userId: string): Promise<string[]> {
    const rows = await this.prisma.friendship.findMany({
      where: { OR: [{ userLowId: userId }, { userHighId: userId }] },
      select: { userLowId: true, userHighId: true },
    });
    return rows.map((row) =>
      row.userLowId === userId ? row.userHighId : row.userLowId,
    );
  }

  async areFriends(
    a: string,
    b: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<boolean> {
    if (a === b) return false;
    const found = await db.friendship.findUnique({
      where: { userLowId_userHighId: friendshipKey(a, b) },
      select: { userLowId: true },
    });
    return found !== null;
  }

  // `none`, `friend`, `incoming` (le compte a recu une demande en attente de l'autre) ou
  // `outgoing` (il lui en a envoyee une).
  async relationship(viewerId: string, otherId: string): Promise<Relationship> {
    if (await this.areFriends(viewerId, otherId)) return 'friend';
    const pending = await this.prisma.friendRequest.findFirst({
      where: {
        status: 'pending',
        OR: [
          { senderId: viewerId, recipientId: otherId },
          { senderId: otherId, recipientId: viewerId },
        ],
      },
      select: { senderId: true },
    });
    if (!pending) return 'none';
    return pending.senderId === viewerId ? 'outgoing' : 'incoming';
  }

  // Le profil `profile` est-il consultable par `viewerId` ?
  async canView(
    viewerId: string,
    profile: { id: string; visibility: 'public' | 'private' },
    db?: Prisma.TransactionClient,
  ): Promise<boolean> {
    if (profile.id === viewerId || profile.visibility === 'public') return true;
    return this.areFriends(viewerId, profile.id, db);
  }

  // Filtre Prisma des offres visibles du compte : les siennes, celles des profils publics,
  // celles de ses amis. Une offre sans profil proprietaire (owner_id nul) n'est vue que de
  // son proprietaire.
  async visibleOffersWhere(
    viewerId: string,
  ): Promise<Prisma.TradeOfferWhereInput> {
    const friends = await this.friendIds(viewerId);
    return {
      OR: [
        { item: { userId: viewerId } },
        { owner: { visibility: 'public' } },
        ...(friends.length > 0 ? [{ ownerId: { in: friends } }] : []),
      ],
    };
  }
}
