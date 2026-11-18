import { Module } from '@nestjs/common';
import { AuthGuardModule } from '../auth-guard';
import { PrismaModule } from '../prisma/prisma.module';
import { TradeOffersController } from './trade-offers.controller';
import { TradeOffersService } from './trade-offers.service';

@Module({
  imports: [PrismaModule, AuthGuardModule],
  controllers: [TradeOffersController],
  providers: [TradeOffersService],
})
export class TradeOffersModule {}
