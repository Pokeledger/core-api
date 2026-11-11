import { Injectable, type PipeTransform } from '@nestjs/common';
import {
  badRequest,
  integerOf,
  oneOf,
  rejectUnknownQuery,
} from '../common/query-params';
import {
  CARD_CRITERIA_NAMES,
  PAGINATION_NAMES,
  readCardCriteria,
  readPagination,
  type CardCriteria,
  type Pagination,
} from '../cards/card-criteria';
import { FINISHES, isFinish, type FinishName } from './finish';

export interface CreateItemInput {
  cardId: string;
  finish: FinishName;
  quantity: number;
  scanned: boolean;
}

export interface UpdateItemInput {
  finish?: FinishName;
  quantity?: number;
  scanned?: boolean;
}

export interface CreateLocalCardInput {
  name: string;
  number: string;
  setId: string;
  finish: FinishName;
  quantity: number;
  scanned: boolean;
}

export const SORTS = ['set', 'name', 'quantity'] as const;
export const ORDERS = ['asc', 'desc'] as const;
export type ItemSort = (typeof SORTS)[number];
export type ItemOrder = (typeof ORDERS)[number];

// Les criteres de carte et la pagination sont communs avec `GET /cards`
// (src/cards/card-criteria.ts) ; le reste ne concerne que les possessions.
export interface ItemFilters extends CardCriteria, Pagination {
  finish?: FinishName;
  minQuantity?: number;
  doublesOnly?: boolean;
  sort: ItemSort;
  order: ItemOrder;
}

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw badRequest('Body must be a JSON object');
  }
  return value as Record<string, unknown>;
}

function rejectUnknown(
  value: Record<string, unknown>,
  allowed: readonly string[],
) {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    throw badRequest(
      `Unknown field${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}`,
    );
  }
}

function quantityOf(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw badRequest('quantity must be an integer greater than or equal to 1');
  }
  return value;
}

function finishOf(value: unknown): FinishName {
  if (!isFinish(value))
    throw badRequest(`finish must be one of: ${FINISHES.join(', ')}`);
  return value;
}

function booleanOf(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean')
    throw badRequest(`${field} must be a boolean`);
  return value;
}

@Injectable()
export class CreateItemPipe implements PipeTransform<unknown, CreateItemInput> {
  transform(value: unknown): CreateItemInput {
    const body = asObject(value);
    rejectUnknown(body, ['cardId', 'finish', 'quantity', 'scanned']);
    if (typeof body.cardId !== 'string' || !body.cardId.trim()) {
      throw badRequest('cardId must be a non-empty string');
    }
    return {
      cardId: body.cardId.trim(),
      finish: finishOf(body.finish),
      quantity: quantityOf(body.quantity),
      scanned:
        body.scanned === undefined ? false : booleanOf(body.scanned, 'scanned'),
    };
  }
}

// Memes limites que le worker de catalog-sync pour les criteres de recherche :
// texte non vide, sans espace en bordure, 200 caracteres au plus.
const MAX_CRITERIA_LENGTH = 200;

function criteriaTextOf(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw badRequest(`${field} must be a non-empty string`);
  }
  const text = value.trim();
  if (text.length > MAX_CRITERIA_LENGTH) {
    throw badRequest(
      `${field} must be at most ${MAX_CRITERIA_LENGTH} characters`,
    );
  }
  return text;
}

@Injectable()
export class CreateLocalCardPipe implements PipeTransform<
  unknown,
  CreateLocalCardInput
> {
  transform(value: unknown): CreateLocalCardInput {
    const body = asObject(value);
    rejectUnknown(body, [
      'name',
      'number',
      'setId',
      'finish',
      'quantity',
      'scanned',
    ]);
    const setId = criteriaTextOf(body.setId, 'setId');
    if (setId === '.' || setId === '..')
      throw badRequest('setId is not a valid id');
    return {
      name: criteriaTextOf(body.name, 'name'),
      number: criteriaTextOf(body.number, 'number'),
      setId,
      finish: finishOf(body.finish),
      quantity: quantityOf(body.quantity),
      scanned:
        body.scanned === undefined ? false : booleanOf(body.scanned, 'scanned'),
    };
  }
}

@Injectable()
export class UpdateItemPipe implements PipeTransform<unknown, UpdateItemInput> {
  transform(value: unknown): UpdateItemInput {
    const body = asObject(value);
    rejectUnknown(body, ['finish', 'quantity', 'scanned']);
    const input: UpdateItemInput = {
      ...(body.finish === undefined ? {} : { finish: finishOf(body.finish) }),
      ...(body.quantity === undefined
        ? {}
        : { quantity: quantityOf(body.quantity) }),
      ...(body.scanned === undefined
        ? {}
        : { scanned: booleanOf(body.scanned, 'scanned') }),
    };
    if (Object.keys(input).length === 0)
      throw badRequest('At least one field must be provided');
    return input;
  }
}

const FILTER_NAMES = [
  ...CARD_CRITERIA_NAMES,
  ...PAGINATION_NAMES,
  'finish',
  'minQuantity',
  'doublesOnly',
  'sort',
  'order',
] as const;

@Injectable()
export class ItemFiltersPipe implements PipeTransform<
  Record<string, unknown>,
  ItemFilters
> {
  transform(query: Record<string, unknown>): ItemFilters {
    rejectUnknownQuery(query, FILTER_NAMES);

    const has = (name: string) => query[name] !== undefined;
    return {
      ...readCardCriteria(query),
      ...readPagination(query),
      ...(has('finish')
        ? { finish: oneOf(query.finish, 'finish', FINISHES) }
        : {}),
      ...(has('minQuantity')
        ? { minQuantity: integerOf(query.minQuantity, 'minQuantity', 1) }
        : {}),
      ...(has('doublesOnly')
        ? {
            doublesOnly:
              oneOf(query.doublesOnly, 'doublesOnly', ['true', 'false']) ===
              'true',
          }
        : {}),
      sort: has('sort') ? oneOf(query.sort, 'sort', SORTS) : 'set',
      order: has('order') ? oneOf(query.order, 'order', ORDERS) : 'asc',
    };
  }
}
