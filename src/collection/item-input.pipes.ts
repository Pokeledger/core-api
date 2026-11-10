import {
  BadRequestException,
  Injectable,
  type PipeTransform,
} from '@nestjs/common';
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

export interface ItemFilters {
  name?: string;
  setId?: string;
  supertype?: string;
  rarity?: string;
  number?: string;
  pokedex?: number;
  secret?: boolean;
  finish?: FinishName;
  minQuantity?: number;
  doublesOnly?: boolean;
  sort: ItemSort;
  order: ItemOrder;
  page: number;
  pageSize: number;
}

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

const bad = (message: string) => new BadRequestException(message);

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw bad('Body must be a JSON object');
  }
  return value as Record<string, unknown>;
}

function rejectUnknown(
  value: Record<string, unknown>,
  allowed: readonly string[],
) {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    throw bad(
      `Unknown field${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}`,
    );
  }
}

function quantityOf(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw bad('quantity must be an integer greater than or equal to 1');
  }
  return value;
}

function finishOf(value: unknown): FinishName {
  if (!isFinish(value))
    throw bad(`finish must be one of: ${FINISHES.join(', ')}`);
  return value;
}

function booleanOf(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') throw bad(`${field} must be a boolean`);
  return value;
}

@Injectable()
export class CreateItemPipe implements PipeTransform<unknown, CreateItemInput> {
  transform(value: unknown): CreateItemInput {
    const body = asObject(value);
    rejectUnknown(body, ['cardId', 'finish', 'quantity', 'scanned']);
    if (typeof body.cardId !== 'string' || !body.cardId.trim()) {
      throw bad('cardId must be a non-empty string');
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
    throw bad(`${field} must be a non-empty string`);
  }
  const text = value.trim();
  if (text.length > MAX_CRITERIA_LENGTH) {
    throw bad(`${field} must be at most ${MAX_CRITERIA_LENGTH} characters`);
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
    if (setId === '.' || setId === '..') throw bad('setId is not a valid id');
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
      throw bad('At least one field must be provided');
    return input;
  }
}

function textOf(value: unknown, name: string): string {
  if (typeof value !== 'string')
    throw bad(`Query parameter ${name} must be a single string`);
  const text = value.trim();
  if (!text) throw bad(`Query parameter ${name} must be a non-empty string`);
  return text;
}

function integerOf(
  value: unknown,
  name: string,
  min: number,
  max?: number,
): number {
  const text = textOf(value, name);
  const number = Number(text);
  if (
    !/^\d+$/.test(text) ||
    number < min ||
    (max !== undefined && number > max)
  ) {
    throw bad(
      `Query parameter ${name} must be an integer between ${min} and ${max ?? 'infinity'}`,
    );
  }
  return number;
}

function oneOf<T extends string>(
  value: unknown,
  name: string,
  allowed: readonly T[],
): T {
  const text = textOf(value, name);
  if (!(allowed as readonly string[]).includes(text)) {
    throw bad(`Query parameter ${name} must be one of: ${allowed.join(', ')}`);
  }
  return text as T;
}

const FILTER_NAMES = [
  'name',
  'setId',
  'supertype',
  'rarity',
  'number',
  'pokedex',
  'secret',
  'finish',
  'minQuantity',
  'doublesOnly',
  'sort',
  'order',
  'page',
  'pageSize',
] as const;

@Injectable()
export class ItemFiltersPipe implements PipeTransform<
  Record<string, unknown>,
  ItemFilters
> {
  transform(query: Record<string, unknown>): ItemFilters {
    const unknown = Object.keys(query).filter(
      (name) => !(FILTER_NAMES as readonly string[]).includes(name),
    );
    if (unknown.length > 0)
      throw bad(`Unknown query parameter: ${unknown.join(', ')}`);

    const has = (name: string) => query[name] !== undefined;
    return {
      ...(has('name') ? { name: textOf(query.name, 'name') } : {}),
      ...(has('setId') ? { setId: textOf(query.setId, 'setId') } : {}),
      ...(has('supertype')
        ? { supertype: textOf(query.supertype, 'supertype') }
        : {}),
      ...(has('rarity') ? { rarity: textOf(query.rarity, 'rarity') } : {}),
      ...(has('number') ? { number: textOf(query.number, 'number') } : {}),
      ...(has('pokedex')
        ? { pokedex: integerOf(query.pokedex, 'pokedex', 1) }
        : {}),
      ...(has('secret')
        ? {
            secret: oneOf(query.secret, 'secret', ['true', 'false']) === 'true',
          }
        : {}),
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
      page: has('page') ? integerOf(query.page, 'page', 1) : 1,
      pageSize: has('pageSize')
        ? integerOf(query.pageSize, 'pageSize', 1, MAX_PAGE_SIZE)
        : DEFAULT_PAGE_SIZE,
    };
  }
}
