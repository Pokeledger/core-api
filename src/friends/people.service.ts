import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  PUBLIC_PROFILE_SELECT,
  toPublicProfile,
  type PublicProfileRow,
  type PublicProfileView,
} from '../social/public-profile';
import {
  SocialGraphService,
  type Relationship,
} from '../social/social-graph.service';
import { profileNotFound } from './friend-errors';
import type { Paging } from './friend-input.pipes';

export interface PersonView {
  profile: PublicProfileView;
  canView: boolean;
  relationship: Relationship;
}

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

// Lire un profil public et chercher des comptes par pseudo (social-contract.md du frontend).
@Injectable()
export class PeopleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly graph: SocialGraphService,
  ) {}

  // Inconnu ou inaccessible (profil prive d'un non-ami) : le meme 404.
  async read(viewerId: string, profileId: string): Promise<PublicProfileView> {
    const row = await this.prisma.profile.findUnique({
      where: { id: profileId },
      select: PUBLIC_PROFILE_SELECT,
    });
    if (!row || !(await this.graph.canView(viewerId, row))) {
      throw profileNotFound();
    }
    return toPublicProfile(row);
  }

  // Sous-chaine de `username` seulement, sans casse. Ordre : pseudo exact d'abord, puis pseudo
  // en minuscules (ordre des octets, stable d'une base a l'autre), puis id. Jamais le compte
  // connecte. `position` evite d'avoir a echapper `%` et `_`.
  async search(
    viewerId: string,
    query: Paging & { username: string },
  ): Promise<Page<PersonView>> {
    const { username, page, pageSize } = query;
    if (username === '') return { items: [], page, pageSize, total: 0 };
    const offset = (page - 1) * pageSize;
    const matches = Prisma.sql`id <> ${viewerId}::uuid AND position(lower(${username}) in lower(username)) > 0`;
    const [ids, counted] = await Promise.all([
      this.prisma.$queryRaw<{ id: string }[]>`
        SELECT id::text AS id FROM collection.profiles
        WHERE ${matches}
        ORDER BY (lower(username) = lower(${username})) DESC,
                 lower(username) COLLATE "C", id
        LIMIT ${pageSize} OFFSET ${offset}`,
      this.prisma.$queryRaw<{ total: number }[]>`
        SELECT count(*)::int AS total FROM collection.profiles WHERE ${matches}`,
    ]);
    const rows = await this.rowsInOrder(ids.map((row) => row.id));
    const relations = await this.relationships(
      viewerId,
      rows.map((row) => row.id),
    );
    return {
      items: rows.map((row) => {
        const relationship = relations.get(row.id) ?? 'none';
        return {
          profile: toPublicProfile(row),
          canView: row.visibility === 'public' || relationship === 'friend',
          relationship,
        };
      }),
      page,
      pageSize,
      total: counted[0]?.total ?? 0,
    };
  }

  private async rowsInOrder(ids: string[]): Promise<PublicProfileRow[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.profile.findMany({
      where: { id: { in: ids } },
      select: PUBLIC_PROFILE_SELECT,
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  }

  // La relation du compte avec chacun des autres, en deux requetes pour toute la page.
  private async relationships(
    viewerId: string,
    ids: string[],
  ): Promise<Map<string, Relationship>> {
    const result = new Map<string, Relationship>();
    if (ids.length === 0) return result;
    const [friendships, requests] = await Promise.all([
      this.prisma.friendship.findMany({
        where: {
          OR: [
            { userLowId: viewerId, userHighId: { in: ids } },
            { userHighId: viewerId, userLowId: { in: ids } },
          ],
        },
        select: { userLowId: true, userHighId: true },
      }),
      this.prisma.friendRequest.findMany({
        where: {
          status: 'pending',
          OR: [
            { senderId: viewerId, recipientId: { in: ids } },
            { recipientId: viewerId, senderId: { in: ids } },
          ],
        },
        select: { senderId: true, recipientId: true },
      }),
    ]);
    for (const request of requests) {
      if (request.senderId === viewerId) {
        result.set(request.recipientId, 'outgoing');
      } else result.set(request.senderId, 'incoming');
    }
    for (const row of friendships) {
      result.set(
        row.userLowId === viewerId ? row.userHighId : row.userLowId,
        'friend',
      );
    }
    return result;
  }
}
