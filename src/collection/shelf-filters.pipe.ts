import { Injectable, type PipeTransform } from '@nestjs/common';
import {
  PAGINATION_NAMES,
  readCardCriteria,
  readPagination,
  type CardCriteria,
  type Pagination,
} from '../cards/card-criteria';
import { MAX_INT4 } from '../common/api-errors';
import { integerOf, oneOf, rejectUnknownQuery } from '../common/query-params';
import { FINISHES, type FinishName } from './finish';

// Filtres de `GET /collection/sets` et `GET /collection/summary` (docs/api/inventory.md, et
// `InventoryApi.listSets` / `InventoryApi.summary` du frontend) : les noms et les règles de
// `GET /collection/items`, mêmes erreurs 400. Un paramètre qui ne s'applique pas à la route
// est refusé, jamais ignoré.

export const SHELF_SORTS = ['name', 'cards', 'cards_asc'] as const;
export type ShelfSort = (typeof SHELF_SORTS)[number];

interface PossessionFilters {
  finish?: FinishName;
  quantity?: number;
  minQuantity?: number;
}

// `setId` ne s'applique pas aux rayons : un rayon EST une extension.
export interface SetsFilters
  extends
    Pagination,
    PossessionFilters,
    Pick<CardCriteria, 'name' | 'rarity' | 'nationalPokedexNumber'> {
  sort: ShelfSort;
}

export interface SummaryFilters
  extends
    PossessionFilters,
    Pick<CardCriteria, 'name' | 'setId' | 'rarity' | 'nationalPokedexNumber'> {}

const SHARED_NAMES = [
  'name',
  'rarity',
  'nationalPokedexNumber',
  'finish',
  'quantity',
  'minQuantity',
] as const;
const SETS_NAMES = [...SHARED_NAMES, ...PAGINATION_NAMES, 'sort'] as const;
const SUMMARY_NAMES = [...SHARED_NAMES, 'setId'] as const;

// Quantité d'UNE possession (une carte, une finition), jamais le total de la carte.
function readPossessionFilters(
  query: Record<string, unknown>,
): PossessionFilters {
  const has = (name: string) => query[name] !== undefined;
  return {
    ...(has('finish')
      ? { finish: oneOf(query.finish, 'finish', FINISHES) }
      : {}),
    ...(has('quantity')
      ? { quantity: integerOf(query.quantity, 'quantity', 1, MAX_INT4) }
      : {}),
    ...(has('minQuantity')
      ? {
          minQuantity: integerOf(query.minQuantity, 'minQuantity', 1, MAX_INT4),
        }
      : {}),
  };
}

@Injectable()
export class SetsFiltersPipe implements PipeTransform<
  Record<string, unknown>,
  SetsFilters
> {
  transform(query: Record<string, unknown>): SetsFilters {
    rejectUnknownQuery(query, SETS_NAMES);
    return {
      ...readCardCriteria(query),
      ...readPossessionFilters(query),
      ...readPagination(query),
      sort:
        query.sort === undefined
          ? 'name'
          : oneOf(query.sort, 'sort', SHELF_SORTS),
    };
  }
}

@Injectable()
export class SummaryFiltersPipe implements PipeTransform<
  Record<string, unknown>,
  SummaryFilters
> {
  transform(query: Record<string, unknown>): SummaryFilters {
    rejectUnknownQuery(query, SUMMARY_NAMES);
    return { ...readCardCriteria(query), ...readPossessionFilters(query) };
  }
}
