import {
  BadRequestException,
  Injectable,
  type PipeTransform,
} from '@nestjs/common';
import { CardFiltersPipe } from './card-filters.pipe';

export interface CardMatchInput {
  name?: string;
  collectorNumber?: string;
  pokedexNumber?: number;
}

export interface CardMatchPage {
  page: number;
  pageSize: number;
}

@Injectable()
export class CardMatchBodyPipe implements PipeTransform<
  unknown,
  CardMatchInput
> {
  transform(value: unknown): CardMatchInput {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new BadRequestException('Body must be a JSON object');
    }
    const body = value as Record<string, unknown>;
    const unknown = Object.keys(body).filter(
      (key) => !['name', 'collectorNumber', 'pokedexNumber'].includes(key),
    );
    if (unknown.length) {
      throw new BadRequestException(`Unknown field: ${unknown.join(', ')}`);
    }
    const input: CardMatchInput = {};
    for (const field of ['name', 'collectorNumber'] as const) {
      const value = body[field];
      if (value === undefined || value === null) continue;
      if (typeof value !== 'string' || value.trim().length > 100) {
        throw new BadRequestException(
          `${field} must be a string of at most 100 characters`,
        );
      }
      if (value.trim()) input[field] = value.trim();
    }
    if (input.collectorNumber && !/^\d+\/\d+$/.test(input.collectorNumber)) {
      throw new BadRequestException(
        'collectorNumber must have the form number/total',
      );
    }
    if (body.pokedexNumber !== undefined && body.pokedexNumber !== null) {
      if (
        typeof body.pokedexNumber !== 'number' ||
        !Number.isInteger(body.pokedexNumber) ||
        body.pokedexNumber < 1 ||
        body.pokedexNumber > 1500
      ) {
        throw new BadRequestException(
          'pokedexNumber must be an integer from 1 to 1500',
        );
      }
      input.pokedexNumber = body.pokedexNumber;
    }
    return input;
  }
}

@Injectable()
export class CardMatchPagePipe implements PipeTransform<
  Record<string, unknown>,
  CardMatchPage
> {
  transform(query: Record<string, unknown>): CardMatchPage {
    for (const key of Object.keys(query)) {
      if (key !== 'page' && key !== 'pageSize') {
        throw new BadRequestException(`Unknown query parameter: ${key}`);
      }
    }
    const filters = new CardFiltersPipe().transform({
      pageSize: '10',
      ...query,
    });
    return { page: filters.page!, pageSize: filters.pageSize! };
  }
}
