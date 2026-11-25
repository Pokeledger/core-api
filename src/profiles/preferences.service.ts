import { Injectable } from '@nestjs/common';
import type { AuthenticatedSession } from '../auth-guard';
import { PrismaService } from '../prisma/prisma.service';
import { DEFAULT_PREFERENCES, type Preferences } from './preferences-input';

const fields = { theme: true, darkMode: true, language: true } as const;

/**
 * Préférences d'affichage du compte (P2A26E1-200). Le compte vient toujours de la session :
 * un utilisateur ne lit ni ne modifie jamais celles d'un autre (RM-ACC-14).
 */
@Injectable()
export class PreferencesService {
  constructor(private readonly prisma: PrismaService) {}

  async read(session: AuthenticatedSession): Promise<Preferences> {
    const stored = await this.prisma.accountPreference.findUnique({
      where: { userId: session.userId },
      select: fields,
    });
    return stored ?? DEFAULT_PREFERENCES;
  }

  async update(
    session: AuthenticatedSession,
    changes: Partial<Preferences>,
  ): Promise<Preferences> {
    if (Object.keys(changes).length === 0) return this.read(session);
    // Upsert atomique : la première modification crée la ligne avec les défauts pour les autres champs.
    return this.prisma.accountPreference.upsert({
      where: { userId: session.userId },
      create: { userId: session.userId, ...DEFAULT_PREFERENCES, ...changes },
      update: changes,
      select: fields,
    });
  }
}
