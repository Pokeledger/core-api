import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { CardsModule } from './cards/cards.module';
import { BindersModule } from './binders/binders.module';
import { CollectionModule } from './collection/collection.module';
import { PrismaModule } from './prisma/prisma.module';

@Module({
  imports: [PrismaModule, CardsModule, BindersModule, CollectionModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
