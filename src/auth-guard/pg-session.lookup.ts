import type { AuthenticatedSession, Role } from './session';
import { SessionLookup } from './session-lookup';

export interface SessionRow {
  user_id: string;
  username: string;
  role: string;
}

// Ce que Core demande à la base : une seule méthode, remplaçable dans les tests.
export interface RawQueryClient {
  $queryRaw<T = unknown>(
    query: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<T>;
}

const KNOWN_ROLES: ReadonlySet<string> = new Set<Role>(['user', 'admin']);

// Vrai fournisseur de sessions : lit auth.sessions en LECTURE SEULE (SELECT accordé
// à core_svc par la migration d'Auth). Core n'écrit jamais dans le schéma auth.
// L'expiration est jugée une seule fois, par la base (`expires_at > now()`).
export class PgSessionLookup extends SessionLookup {
  constructor(private readonly db: RawQueryClient) {
    super();
  }

  async find(tokenHash: string): Promise<AuthenticatedSession | null> {
    const rows = await this.db.$queryRaw<SessionRow[]>`
      SELECT user_id, username, role
      FROM auth.sessions
      WHERE token_hash = ${tokenHash} AND expires_at > now()`;

    const row = rows[0];
    if (!row) return null;
    if (!KNOWN_ROLES.has(row.role)) return null;

    return {
      userId: row.user_id,
      username: row.username,
      role: row.role as Role,
    };
  }
}
