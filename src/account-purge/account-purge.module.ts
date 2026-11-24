import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AccountPurgeScheduler } from './account-purge.scheduler';
import { AccountPurgeService } from './account-purge.service';

// P2A26E1-199 : purge des données d'un compte supprimé par Auth. Aucune route.
@Module({
  imports: [PrismaModule],
  providers: [AccountPurgeService, AccountPurgeScheduler],
  exports: [AccountPurgeService],
})
export class AccountPurgeModule {}
