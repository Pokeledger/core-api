import { Module } from '@nestjs/common';
import { MockSessionLookup } from './mock-session.lookup';
import { SessionGuard } from './session.guard';
import { SessionLookup } from './session-lookup';

@Module({
  providers: [
    // Pour brancher le vrai Auth : remplacer MockSessionLookup par l'adaptateur
    // qui lit auth.sessions (rôle core_svc). Rien d'autre ne change.
    { provide: SessionLookup, useClass: MockSessionLookup },
    SessionGuard,
  ],
  exports: [SessionLookup, SessionGuard],
})
export class AuthGuardModule {}
