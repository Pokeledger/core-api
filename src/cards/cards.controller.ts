import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { CardFiltersPipe } from './card-filters.pipe';
import { CardsRouteEnabledGuard } from './cards-route-enabled.guard';
import { CardsService } from './cards.service';
import type { CardFilters } from './cards.service';

@Controller('cards')
export class CardsController {
  constructor(private readonly cardsService: CardsService) {}

  @Get()
  @UseGuards(CardsRouteEnabledGuard)
  findAll(@Query(CardFiltersPipe) filters: CardFilters): Promise<unknown[]> {
    return this.cardsService.findAll(filters);
  }
}
