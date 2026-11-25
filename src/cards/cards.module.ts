import { Module } from '@nestjs/common';
import { AuthGuardModule } from '../auth-guard';
import { CollectionModule } from '../collection/collection.module';
import { PrismaModule } from '../prisma/prisma.module';
import { CardFiltersPipe } from './card-filters.pipe';
import { CardsController } from './cards.controller';
import { CardsService } from './cards.service';
import { RaritiesController } from './rarities.controller';
import { SetsController } from './sets.controller';
import { SetsService } from './sets.service';

@Module({
  imports: [PrismaModule, AuthGuardModule, CollectionModule],
  controllers: [CardsController, SetsController, RaritiesController],
  providers: [CardsService, SetsService, CardFiltersPipe],
})
export class CardsModule {}
