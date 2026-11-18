import { Injectable } from '@nestjs/common';
import type { AuthenticatedSession } from './session';
import { SessionLookup } from './session-lookup';
import { hashToken } from './token';

// Faux utilisateurs pour développer Core sans le vrai Auth.
// Les jetons respectent le format attendu par le garde (16 caractères ou plus).
export const MOCK_TOKEN_USER_A = 'mock-token-user-a';
export const MOCK_TOKEN_USER_B = 'mock-token-user-b';
export const MOCK_USER_A_ID = '11111111-1111-4111-8111-111111111111';
export const MOCK_USER_B_ID = '22222222-2222-4222-8222-222222222222';

const MOCK_SESSIONS: ReadonlyMap<string, AuthenticatedSession> = new Map([
  [
    hashToken(MOCK_TOKEN_USER_A),
    { userId: MOCK_USER_A_ID, username: 'TrainerA', role: 'user' },
  ],
  [
    hashToken(MOCK_TOKEN_USER_B),
    { userId: MOCK_USER_B_ID, username: 'TrainerB', role: 'user' },
  ],
]);

// Fournisseur de sessions réservé au développement et aux tests. En production,
// auth-guard.module.ts utilise PgSessionLookup (lecture de auth.sessions).
@Injectable()
export class MockSessionLookup extends SessionLookup {
  constructor() {
    super();
    if (process.env.NODE_ENV === 'production') {
      throw new Error('MockSessionLookup must not be used in production.');
    }
  }

  find(tokenHash: string): Promise<AuthenticatedSession | null> {
    return Promise.resolve(MOCK_SESSIONS.get(tokenHash) ?? null);
  }
}
