import { Injectable, Logger } from '@nestjs/common';
import { ProfileDirectory } from '../social/profile-directory.service';
import type { AuthenticatedSession } from './session';

// Comptes dont le profil est deja a jour dans ce processus : compte -> pseudo vu + date.
// Memoire bornee (quelques dizaines de Mo au pire) et limitee dans le temps : un profil
// supprime ou un pseudo change par une autre instance est corrige au plus tard apres ce delai.
export const KNOWN_ACCOUNTS_MAX = 10_000;
export const KNOWN_ACCOUNT_TTL_MS = 10 * 60 * 1000;

// Un compte doit etre trouvable par pseudo des sa premiere requete authentifiee, meme s'il n'a
// pas encore ouvert Echanges (P2A26E1-177). Le garde appelle ensureOnce ; la base n'est
// interrogee qu'a la premiere requete du compte, ou quand son pseudo change, ou apres le delai.
// La creation elle-meme (ProfileDirectory.ensure) est idempotente et sans course entre
// instances : INSERT ... ON CONFLICT DO NOTHING.
@Injectable()
export class FirstCallProfile {
  private readonly logger = new Logger(FirstCallProfile.name);
  private readonly known = new Map<
    string,
    { username: string; checkedAt: number }
  >();
  private readonly pending = new Map<string, Promise<void>>();

  constructor(private readonly directory: ProfileDirectory) {}

  async ensureOnce(session: AuthenticatedSession): Promise<void> {
    const { userId, username } = session;
    const known = this.known.get(userId);
    if (
      known?.username === username &&
      Date.now() - known.checkedAt < KNOWN_ACCOUNT_TTL_MS
    ) {
      return;
    }

    // Requetes simultanees d'un meme compte et d'un meme pseudo : un seul appel a la base.
    const key = `${userId}:${username}`;
    let running = this.pending.get(key);
    if (!running) {
      running = this.create(session).finally(() => this.pending.delete(key));
      this.pending.set(key, running);
    }
    await running;
  }

  // Le profil est un plus pour la requete en cours : une panne ne la fait pas echouer, et
  // rien n'est memorise, donc la requete suivante reessaie.
  private async create(session: AuthenticatedSession): Promise<void> {
    try {
      await this.directory.ensure(session);
    } catch (error) {
      this.logger.warn(
        `Profile of account ${session.userId} not created: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return;
    }
    this.remember(session);
  }

  private remember({ userId, username }: AuthenticatedSession): void {
    this.known.delete(userId);
    this.known.set(userId, { username, checkedAt: Date.now() });
    if (this.known.size > KNOWN_ACCOUNTS_MAX) {
      const oldest = this.known.keys().next().value;
      if (oldest !== undefined) this.known.delete(oldest);
    }
  }
}
