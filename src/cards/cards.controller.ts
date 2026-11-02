import {
  BadRequestException,
  Controller,
  Get,
  Headers,
  NotFoundException,
} from '@nestjs/common';
import { CardsService } from './cards.service';

@Controller('cards')
export class CardsController {
  constructor(private readonly cardsService: CardsService) {}

  @Get()
  findAll(
    @Headers('x-page') pageHeader?: string,
    @Headers('x-page-size') pageSizeHeader?: string,
  ): Promise<unknown[]> {
    if (
      process.env.NODE_ENV !== 'development' ||
      process.env.ENABLE_UNPROTECTED_CARDS_ROUTE !== 'true'
    ) {
      throw new NotFoundException();
    }

    return this.cardsService.findPage(
      this.parseHeader(pageHeader, 1),
      this.parseHeader(pageSizeHeader, 20),
    );
  }

  private parseHeader(value: string | undefined, defaultValue: number): number {
    if (value === undefined) {
      return defaultValue;
    }
    if (!/^\d+$/.test(value)) {
      throw new BadRequestException('Pagination headers must be integers');
    }
    return Number(value);
  }
}
