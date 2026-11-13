import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';
import type { CardFilters } from './cards.service';

const cardFilterNames: ReadonlySet<string> = new Set([
  'name',
  'setId',
  'rarity',
  'supertype',
  'type',
]);

function isCardFilterName(name: string): name is keyof CardFilters {
  return cardFilterNames.has(name);
}

@Injectable()
export class CardFiltersPipe implements PipeTransform<
  Record<string, unknown>,
  CardFilters
> {
  transform(query: Record<string, unknown>): CardFilters {
    const filters: CardFilters = {};
    for (const [name, value] of Object.entries(query)) {
      if (!isCardFilterName(name)) {
        throw new BadRequestException(`Unknown query parameter: ${name}`);
      }
      if (typeof value !== 'string') {
        throw new BadRequestException(
          `Query parameter ${name} must be a string`,
        );
      }
      filters[name] = value;
    }
    return filters;
  }
}
