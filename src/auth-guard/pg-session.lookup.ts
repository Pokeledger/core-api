import type { AuthenticatedSession, Role } from './session';
import { SessionLookup } from './session-lookup';

export interface SessionRow {
  user_id: string;
  role: string;
  expires_at: Date;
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
export class PgSessionLookup extends SessionLookup {
  constructor(
    private readonly db: RawQueryClient,
    private readonly now: () => Date = () => new Date(),
  ) {
    super();
  }

  async find(tokenHash: string): Promise<AuthenticatedSession | null> {
    const rows = await this.db.$queryRaw<SessionRow[]>`
      SELECT user_id, role, expires_at
      FROM auth.sessions
      WHERE token_hash = ${tokenHash} AND expires_at > now()`;

    const row = rows[0];
    if (!row) return null;
    if (row.expires_at.getTime() <= this.now().getTime()) return null;
    if (!KNOWN_ROLES.has(row.role)) return null;

    return { userId: row.user_id, role: row.role as Role };
  }
}
