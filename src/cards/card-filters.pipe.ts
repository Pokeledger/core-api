import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';
import type { CardFilters } from './cards.service';

const cardFilterNames: ReadonlySet<string> = new Set([
  'name',
  'setId',
  'rarity',
  'supertype',
  'type',
]);

function isCardFilterName(
  name: string,
): name is 'name' | 'setId' | 'rarity' | 'supertype' | 'type' {
  return cardFilterNames.has(name);
}

@Injectable()
export class CardFiltersPipe implements PipeTransform<
  Record<string, unknown>,
  CardFilters
> {
  transform(query: Record<string, unknown>): CardFilters {
    const filters: CardFilters = { page: 1, pageSize: 20 };
    for (const [name, value] of Object.entries(query)) {
      if (name === 'page' || name === 'pageSize') {
        if (
          typeof value !== 'string' ||
          !/^\d+$/.test(value) ||
          !Number.isSafeInteger(Number(value)) ||
          Number(value) < 1 ||
          (name === 'pageSize' && Number(value) > 100)
        ) {
          throw new BadRequestException(`Invalid query parameter: ${name}`);
        }
        filters[name] = Number(value);
        continue;
      }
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
    if (((filters.page ?? 1) - 1) * (filters.pageSize ?? 20) > 2147483647) {
      throw new BadRequestException('Page offset is too large');
    }
    return filters;
  }
}
