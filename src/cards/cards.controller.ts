import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Query,
} from '@nestjs/common';
import { CardsService } from './cards.service';
import type { CardFilters } from './cards.service';

const cardFilterNames: ReadonlySet<string> = new Set([
  'name',
  'setId',
  'rarity',
  'supertype',
  'type',
]);

@Controller('cards')
export class CardsController {
  constructor(private readonly cardsService: CardsService) {}

  @Get()
  findAll(@Query() filters: CardFilters): Promise<unknown[]> {
    if (
      process.env.NODE_ENV !== 'development' ||
      process.env.ENABLE_UNPROTECTED_CARDS_ROUTE !== 'true'
    ) {
      throw new NotFoundException();
    }

    for (const [name, value] of Object.entries(filters)) {
      if (!cardFilterNames.has(name)) {
        throw new BadRequestException(`Unknown query parameter: ${name}`);
      }
      if (typeof value !== 'string') {
        throw new BadRequestException(
          `Query parameter ${name} must be a string`,
        );
      }
    }
    return this.cardsService.findAll(filters);
  }
}
