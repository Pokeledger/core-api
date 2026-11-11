import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { CardsModule } from './cards/cards.module';
import { CatalogSyncModule } from './catalog/catalog-sync.module';
import { CatalogSyncScheduler } from './catalog/catalog-sync-scheduler.service';
import { PrismaModule } from './prisma/prisma.module';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    PrismaModule,
    CardsModule,
    CatalogSyncModule,
  ],
  controllers: [AppController],
  providers: [AppService, CatalogSyncScheduler],
})
export class AppModule {}
