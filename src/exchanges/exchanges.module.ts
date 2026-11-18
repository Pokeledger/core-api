import { Module } from '@nestjs/common';
import { AuthGuardModule } from '../auth-guard';
import { AuthUserEmailModule } from '../auth-user-email/auth-user-email.module';
import { PrismaModule } from '../prisma/prisma.module';
import { ExchangesController } from './exchanges.controller';
import { ExchangesService } from './exchanges.service';

@Module({
  imports: [PrismaModule, AuthGuardModule, AuthUserEmailModule],
  controllers: [ExchangesController],
  providers: [ExchangesService],
})
export class ExchangesModule {}
