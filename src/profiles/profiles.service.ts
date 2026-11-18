import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedSession } from '../auth-guard';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const ownerFields = {
  id: true,
  username: true,
  displayName: true,
  avatarId: true,
  visibility: true,
  contactMessage: true,
  revision: true,
} satisfies Prisma.ProfileSelect;

function ownerView(
  profile: Prisma.ProfileGetPayload<{ select: typeof ownerFields }>,
) {
  const { avatarId, ...fields } = profile;
  return {
    ...fields,
    avatarUrl: avatarId ? `profiles/avatars/${avatarId}` : null,
  };
}

@Injectable()
export class ProfilesService {
  constructor(private readonly prisma: PrismaService) {}

  // Crée le profil au premier passage, puis garde le pseudo copié aligné sur
  // celui de la session Auth. Le nom affiché et la révision ne bougent pas.
  private async ensureProfile({ userId, username }: AuthenticatedSession) {
    await this.prisma.profile.createMany({
      data: { id: userId, username, displayName: username },
      skipDuplicates: true,
    });
    await this.prisma.profile.updateMany({
      where: { id: userId, NOT: { username } },
      data: { username },
    });
  }

  async read(session: AuthenticatedSession) {
    const query = { where: { id: session.userId }, select: ownerFields };
    const existing = await this.prisma.profile.findUnique(query);
    if (existing?.username === session.username) return ownerView(existing);

    await this.ensureProfile(session);
    return ownerView(await this.prisma.profile.findUniqueOrThrow(query));
  }

  async update(
    session: AuthenticatedSession,
    expectedRevision: number,
    changes: Prisma.ProfileUpdateManyMutationInput,
  ) {
    await this.ensureProfile(session);
    const [updated] = await this.prisma.profile.updateManyAndReturn({
      where: { id: session.userId, revision: expectedRevision },
      data: { ...changes, revision: { increment: 1 } },
      select: ownerFields,
    });
    if (!updated) {
      throw new ConflictException({
        code: 'REVISION_CONFLICT',
        message: 'The profile revision has changed',
      });
    }
    return ownerView(updated);
  }

  setAvatar(session: AuthenticatedSession, revision: number, bytes: Buffer) {
    return this.update(session, revision, {
      avatarId: randomUUID(),
      avatarBytes: new Uint8Array(bytes),
    });
  }

  removeAvatar(session: AuthenticatedSession, revision: number) {
    return this.update(session, revision, {
      avatarId: null,
      avatarBytes: null,
    });
  }

  async readAvatar(avatarId: string) {
    const avatar = await this.prisma.profile.findUnique({
      where: { avatarId },
      select: { avatarBytes: true },
    });
    if (!avatar?.avatarBytes) {
      throw new NotFoundException({
        code: 'AVATAR_NOT_FOUND',
        message: 'Avatar not found',
      });
    }
    return avatar.avatarBytes;
  }
}
