import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { SocialModule } from '../social/social.module';
import { FirstCallProfile } from './first-call-profile';
import { MockSessionLookup } from './mock-session.lookup';
import { PgSessionLookup } from './pg-session.lookup';
import { SessionGuard } from './session.guard';
import { SessionLookup } from './session-lookup';

// En production, les sessions viennent de auth.sessions (lecture seule).
// Hors production, le faux carnet de test (MockSessionLookup) reste utilisé.
export const createSessionLookup = (
  prisma: PrismaService,
  env: NodeJS.ProcessEnv = process.env,
): SessionLookup =>
  env.NODE_ENV === 'production'
    ? new PgSessionLookup(prisma)
    : new MockSessionLookup();

@Module({
  imports: [PrismaModule, SocialModule],
  providers: [
    {
      provide: SessionLookup,
      useFactory: (prisma: PrismaService) => createSessionLookup(prisma),
      inject: [PrismaService],
    },
    FirstCallProfile,
    SessionGuard,
  ],
  exports: [SessionLookup, FirstCallProfile, SessionGuard],
})
export class AuthGuardModule {}
