import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { CardFiltersPipe } from './card-filters.pipe';
import { CardsRouteEnabledGuard } from './cards-route-enabled.guard';
import { CardsController } from './cards.controller';
import { CardsService } from './cards.service';

@Module({
  imports: [PrismaModule],
  controllers: [CardsController],
  providers: [CardsService, CardFiltersPipe, CardsRouteEnabledGuard],
})
export class CardsModule {}
