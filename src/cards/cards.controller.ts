import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import {
  CurrentSession,
  SessionGuard,
  type AuthenticatedSession,
} from '../auth-guard';
import { CardFiltersPipe, CardMatchPipe } from './card-filters.pipe';
import { DEFAULT_PAGE_SIZE } from './card-criteria';
import { CardsService } from './cards.service';
import type { CardFilters } from './cards.service';

@Controller(['catalog/cards', 'catalogue/cards'])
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

  @Get('match')
  match(
    @CurrentSession() session: AuthenticatedSession,
    @Query(CardMatchPipe) filters: CardFilters,
  ) {
    return this.cardsService.match(session.userId, filters, {
      page: filters.page ?? 1,
      pageSize: filters.pageSize ?? DEFAULT_PAGE_SIZE,
    });
  }

  @Get(':id')
  findById(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id') id: string,
  ) {
    return this.cardsService.findById(session.userId, id);
  }
}
