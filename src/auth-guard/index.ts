// Contrat public du garde de session : tout ce qu'un module de Core importe.
export { AuthGuardModule } from './auth-guard.module';
export { CurrentSession } from './current-session.decorator';
export { Roles } from './roles.decorator';
export type { AuthenticatedSession, Role } from './session';
export { SessionGuard } from './session.guard';
export { SessionLookup } from './session-lookup';
