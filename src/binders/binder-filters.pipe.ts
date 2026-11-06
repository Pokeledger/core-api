import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';
import { CardStateValue } from '../generated/prisma/enums';

export interface BinderFilters {
  name?: string;
}

export interface BinderCardFilters {
  name?: string;
  state?: CardStateValue;
  scanned?: boolean;
}

const cardStateValues: Readonly<Record<string, CardStateValue>> = {
  normal: CardStateValue.normal,
  holographique: CardStateValue.holographique,
  'reverse-holo': CardStateValue.reverse_holo,
  'full-holo': CardStateValue.full_holo,
};

@Injectable()
export class BinderFiltersPipe implements PipeTransform<
  Record<string, unknown>,
  BinderFilters
> {
  transform(query: Record<string, unknown>): BinderFilters {
    const filters: BinderFilters = {};
    for (const [name, value] of Object.entries(query)) {
      if (name !== 'name') {
        throw new BadRequestException(`Unknown query parameter: ${name}`);
      }
      if (typeof value !== 'string' || !value.trim()) {
        throw new BadRequestException(
          `Query parameter ${name} must be a non-empty string`,
        );
      }
      filters.name = value.trim();
    }
    return filters;
  }
}

@Injectable()
export class BinderCardFiltersPipe implements PipeTransform<
  Record<string, unknown>,
  BinderCardFilters
> {
  transform(query: Record<string, unknown>): BinderCardFilters {
    const filters: BinderCardFilters = {};
    for (const [name, value] of Object.entries(query)) {
      if (!['name', 'state', 'scanned'].includes(name)) {
        throw new BadRequestException(`Unknown query parameter: ${name}`);
      }
      if (typeof value !== 'string') {
        throw new BadRequestException(
          `Query parameter ${name} must be a string`,
        );
      }
      if (name === 'scanned') {
        if (value !== 'true' && value !== 'false') {
          throw new BadRequestException(
            'Query parameter scanned must be true or false',
          );
        }
        filters.scanned = value === 'true';
      } else {
        if (!value.trim()) {
          throw new BadRequestException(
            `Query parameter ${name} must be a non-empty string`,
          );
        }
        if (name === 'name') filters.name = value.trim();
        else {
          const normalizedState = value.trim();
          if (!Object.hasOwn(cardStateValues, normalizedState)) {
            throw new BadRequestException(
              `Query parameter state must be one of: ${Object.keys(cardStateValues).join(', ')}`,
            );
          }
          filters.state = cardStateValues[normalizedState];
        }
      }
    }
    return filters;
  }
}
