import { Module } from '@nestjs/common';
import { AuthGuardModule } from '../auth-guard';
import { PrismaModule } from '../prisma/prisma.module';
import { SocialModule } from '../social/social.module';
import { TradeOffersController } from './trade-offers.controller';
import { TradeOffersService } from './trade-offers.service';

@Module({
  imports: [PrismaModule, AuthGuardModule, SocialModule],
  controllers: [TradeOffersController],
  providers: [TradeOffersService],
})
export class TradeOffersModule {}
