import type { Prisma } from '../generated/prisma/client';

// `PublicProfile` du frontend (profile-contract.md) : ce que voient les autres comptes, dans
// les amis, les demandes, les propositions et comme proprietaire d'offre. Jamais le message
// de contact (reserve a la route de contact apres acceptation) ni la revision.
export const PUBLIC_PROFILE_SELECT = {
  id: true,
  username: true,
  displayName: true,
  visibility: true,
  avatarId: true,
} satisfies Prisma.ProfileSelect;

export type PublicProfileRow = Prisma.ProfileGetPayload<{
  select: typeof PUBLIC_PROFILE_SELECT;
}>;

export interface PublicProfileView {
  id: string;
  username: string;
  visibility: 'public' | 'private';
  displayName: string;
  avatarUrl: string | null;
}

export function toPublicProfile(row: PublicProfileRow): PublicProfileView {
  return {
    id: row.id,
    username: row.username,
    visibility: row.visibility,
    displayName: row.displayName,
    avatarUrl: row.avatarId ? `profiles/avatars/${row.avatarId}` : null,
  };
}
