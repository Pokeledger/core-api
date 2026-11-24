import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ApiExceptionFilter } from './common/http-exception.filter';
import { CardsModule } from './cards/cards.module';
import { CatalogSyncModule } from './catalog/catalog-sync.module';
import { CatalogSyncScheduler } from './catalog/catalog-sync-scheduler.service';
import { BindersModule } from './binders/binders.module';
import { TradeOffersModule } from './trade-offers/trade-offers.module';
import { TradeProposalsModule } from './trade-proposals/trade-proposals.module';
import { StatisticsModule } from './statistics/statistics.module';
import { ValuationModule } from './valuation/valuation.module';
import { CollectionModule } from './collection/collection.module';
import { GoalsModule } from './goals/goals.module';
import { HistoryModule } from './history/history.module';
import { PokemonModule } from './pokemon/pokemon.module';
import { PrismaModule } from './prisma/prisma.module';
import { FriendsModule } from './friends/friends.module';
import { ProfilesModule } from './profiles/profiles.module';
import { AccountPurgeModule } from './account-purge/account-purge.module';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    PrismaModule,
    ProfilesModule,
    FriendsModule,
    CardsModule,
    BindersModule,
    TradeOffersModule,
    TradeProposalsModule,
    StatisticsModule,
    ValuationModule,
    CollectionModule,
    GoalsModule,
    HistoryModule,
    PokemonModule,
    CatalogSyncModule,
    AccountPurgeModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    CatalogSyncScheduler,
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
  ],
})
export class AppModule {}
