import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ApiExceptionFilter } from './common/http-exception.filter';
import { CardsModule } from './cards/cards.module';
import { BindersModule } from './binders/binders.module';
import { CollectionModule } from './collection/collection.module';
import { PrismaModule } from './prisma/prisma.module';

@Module({
  imports: [PrismaModule, CardsModule, BindersModule, CollectionModule],
  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
  ],
})
export class AppModule {}
