import { Injectable, PipeTransform } from '@nestjs/common';
import { rejectUnknownQuery, textOf } from '../common/query-params';
import {
  CARD_CRITERIA_NAMES,
  PAGINATION_NAMES,
  readCardCriteria,
  readPagination,
} from './card-criteria';
import type { CardFilters } from './cards.service';

// Memes criteres et meme pagination que l'inventaire (`card-criteria.ts`) ;
// `type` (type d'energie de la carte) ne concerne que le catalogue.
const CARD_FILTER_NAMES = [
  ...CARD_CRITERIA_NAMES,
  ...PAGINATION_NAMES,
  'type',
] as const;

@Injectable()
export class CardFiltersPipe implements PipeTransform<
  Record<string, unknown>,
  CardFilters
> {
  transform(query: Record<string, unknown>): CardFilters {
    rejectUnknownQuery(query, CARD_FILTER_NAMES);
    return {
      ...readCardCriteria(query),
      ...readPagination(query),
      ...(query.type === undefined ? {} : { type: textOf(query.type, 'type') }),
    };
  }
}
