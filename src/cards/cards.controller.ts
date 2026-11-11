import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import {
  CurrentSession,
  SessionGuard,
  type AuthenticatedSession,
} from '../auth-guard';
import { CardFiltersPipe } from './card-filters.pipe';
import { CardsService } from './cards.service';
import type { CardFilters } from './cards.service';

// `catalog/cards` est le chemin officiel (comme `catalog/verify`). `cards` reste
// un alias le temps qu'Android change de chemin : a retirer ensuite.
@Controller(['catalog/cards', 'cards'])
@UseGuards(SessionGuard)
export class CardsController {
  constructor(private readonly cardsService: CardsService) {}

  @Get()
  findAll(
    @CurrentSession() session: AuthenticatedSession,
    @Query(CardFiltersPipe) filters: CardFilters,
  ) {
    return this.cardsService.findAll(session.userId, filters);
  }

  @Get(':id')
  findById(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id') id: string,
  ) {
    return this.cardsService.findById(session.userId, id);
  }
}
