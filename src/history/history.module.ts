import { Module } from '@nestjs/common';
import { AuthGuardModule } from '../auth-guard';
import { PrismaModule } from '../prisma/prisma.module';
import { HistoryController } from './history.controller';
import { HistoryService } from './history.service';

@Module({
  imports: [PrismaModule, AuthGuardModule],
  controllers: [HistoryController],
  providers: [HistoryService],
})
export class HistoryModule {}
