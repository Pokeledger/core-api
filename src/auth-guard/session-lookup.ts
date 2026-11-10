import type { AuthenticatedSession } from './session';

// PORT : retrouver une session à partir du hash de son token. Le garde ne connaît que ceci,
// pas la base : dans les tests, une doublure suffit ; en production, pg-session-lookup.ts.
export abstract class SessionLookup {
  abstract find(tokenHash: string): Promise<AuthenticatedSession | null>;
}
