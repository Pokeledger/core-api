import { Module } from '@nestjs/common';
import { AuthGuardModule } from '../auth-guard';
import { PrismaModule } from '../prisma/prisma.module';
import { ValuationController } from './valuation.controller';
import { ValuationService } from './valuation.service';

@Module({
  imports: [PrismaModule, AuthGuardModule],
  controllers: [ValuationController],
  providers: [ValuationService],
})
export class ValuationModule {}
