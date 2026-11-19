import { Module } from '@nestjs/common';
import { AuthGuardModule } from '../auth-guard';
import { PrismaModule } from '../prisma/prisma.module';
import { SocialModule } from '../social/social.module';
import { TradeProposalsController } from './trade-proposals.controller';
import { TradeProposalsService } from './trade-proposals.service';

@Module({
  imports: [PrismaModule, AuthGuardModule, SocialModule],
  controllers: [TradeProposalsController],
  providers: [TradeProposalsService],
})
export class TradeProposalsModule {}
