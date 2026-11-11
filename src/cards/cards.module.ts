import { Module } from '@nestjs/common';
import { AuthGuardModule } from '../auth-guard';
import { PrismaModule } from '../prisma/prisma.module';
import { CardFiltersPipe } from './card-filters.pipe';
import { CardMatchBodyPipe, CardMatchPagePipe } from './card-match.pipes';
import { CardsController } from './cards.controller';
import { CardsService } from './cards.service';

@Module({
  imports: [PrismaModule, AuthGuardModule],
  controllers: [CardsController],
  providers: [
    CardsService,
    CardFiltersPipe,
    CardMatchBodyPipe,
    CardMatchPagePipe,
  ],
})
export class CardsModule {}
