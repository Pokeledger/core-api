import { Injectable, PipeTransform } from '@nestjs/common';
import {
  badRequest,
  integerOf,
  oneOf,
  rejectUnknownQuery,
  textOf,
} from '../common/query-params';
import {
  CARD_CRITERIA_NAMES,
  PAGINATION_NAMES,
  readCardCriteria,
  readPagination,
} from './card-criteria';
import { FINISHES } from '../collection/finish';
import { CARD_SORTS } from './card-order';
import type { CardFilters } from './cards.service';

// Memes criteres et meme pagination que l'inventaire (`card-criteria.ts`) ;
// `type` (type d'energie de la carte), `finish` et `sort` ne concernent que le catalogue.
const CARD_FILTER_NAMES = [
  ...CARD_CRITERIA_NAMES,
  ...PAGINATION_NAMES,
  'type',
  'finish',
  'sort',
  'collectorNumber',
  'pokedexNumber',
] as const;

@Injectable()
export class CardFiltersPipe implements PipeTransform<
  Record<string, unknown>,
  CardFilters
> {
  transform(query: Record<string, unknown>): CardFilters {
    rejectUnknownQuery(query, CARD_FILTER_NAMES);
    const scan =
      query.collectorNumber !== undefined || query.pokedexNumber !== undefined;
    if (scan) {
      const incompatible = [
        'setId',
        'supertype',
        'rarity',
        'number',
        'nationalPokedexNumber',
        'secret',
        'type',
        'finish',
        'sort',
      ];
      if (incompatible.some((key) => query[key] !== undefined)) {
        throw badRequest(
          'Scan parameters cannot be combined with catalog filters',
        );
      }
    }

    const collectorNumber =
      query.collectorNumber === undefined
        ? undefined
        : textOf(query.collectorNumber, 'collectorNumber', 100);
    if (collectorNumber !== undefined && !/^\d+\/\d+$/.test(collectorNumber)) {
      throw badRequest('collectorNumber must have the form number/total');
    }
    return {
      ...readCardCriteria(query),
      ...readPagination(query),
      ...(query.type === undefined ? {} : { type: textOf(query.type, 'type') }),
      ...(query.finish === undefined
        ? {}
        : { finish: oneOf(query.finish, 'finish', FINISHES) }),
      ...(query.sort === undefined
        ? {}
        : { sort: oneOf(query.sort, 'sort', CARD_SORTS) }),
      ...(collectorNumber === undefined ? {} : { collectorNumber }),
      ...(query.pokedexNumber === undefined
        ? {}
        : {
            pokedexNumber: integerOf(
              query.pokedexNumber,
              'pokedexNumber',
              1,
              1500,
            ),
          }),
    };
  }
}

@Injectable()
export class CardMatchPipe extends CardFiltersPipe {
  transform(query: Record<string, unknown>): CardFilters {
    rejectUnknownQuery(query, [
      'name',
      'collectorNumber',
      'pokedexNumber',
      ...PAGINATION_NAMES,
    ]);
    return super.transform(query);
  }
}
