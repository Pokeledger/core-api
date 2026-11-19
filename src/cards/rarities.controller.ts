import { Controller, Get, UseGuards } from '@nestjs/common';
import { SessionGuard } from '../auth-guard';
import { CardsService } from './cards.service';

@Controller('catalog/rarities')
@UseGuards(SessionGuard)
export class RaritiesController {
  constructor(private readonly cards: CardsService) {}

  @Get()
  list() {
    return this.cards.listRarities();
  }
}
