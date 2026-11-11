import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  CurrentSession,
  SessionGuard,
  type AuthenticatedSession,
} from '../auth-guard';
import { CardFiltersPipe } from './card-filters.pipe';
import {
  CardMatchBodyPipe,
  CardMatchPagePipe,
  type CardMatchInput,
  type CardMatchPage,
} from './card-match.pipes';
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

  @Post('match')
  @HttpCode(200)
  match(
    @CurrentSession() session: AuthenticatedSession,
    @Body(CardMatchBodyPipe) input: CardMatchInput,
    @Query(CardMatchPagePipe) page: CardMatchPage,
  ) {
    return this.cardsService.match(session.userId, input, page);
  }

  @Get(':id')
  findById(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id') id: string,
  ) {
    return this.cardsService.findById(session.userId, id);
  }
}
