import {
  BadRequestException,
  Injectable,
  type PipeTransform,
} from '@nestjs/common';
import { invalidCursor } from './history-cursor';

// Parametres de `GET /history/events` (docs/api/history.md). Une valeur absente prend le
// defaut ; une valeur presente mais invalide, inconnue ou repetee est refusee
// (`400 INVALID_QUERY`), jamais ignoree.

export const HISTORY_TYPES = [
  'acquisition',
  'removal',
  'correction',
  'import',
] as const;
export const HISTORY_ORDERS = ['desc', 'asc'] as const;

export type HistoryType = (typeof HISTORY_TYPES)[number];
export type HistoryOrder = (typeof HISTORY_ORDERS)[number];

export interface HistoryQuery {
  limit: number;
  order: HistoryOrder;
  type: HistoryType | undefined;
  cursor: string | undefined;
}

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const ALLOWED = ['limit', 'cursor', 'type', 'order'] as const;

const invalid = (field: string) =>
  new BadRequestException({
    code: 'INVALID_QUERY',
    message: `Query parameter ${field} is invalid`,
    errors: [{ field, code: 'INVALID' }],
  });

function textOf(query: Record<string, unknown>, field: string) {
  const value = query[field];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim()) throw invalid(field);
  return value;
}

// Un curseur present mais vide est illisible : `INVALID_CURSOR`, pas `INVALID_QUERY` (un curseur
// repete reste une requete invalide).
function cursorOf(query: Record<string, unknown>) {
  const value = query.cursor;
  if (typeof value === 'string' && !value.trim()) throw invalidCursor();
  return textOf(query, 'cursor');
}

function choiceOf<T extends string>(
  query: Record<string, unknown>,
  field: string,
  choices: readonly T[],
): T | undefined {
  const value = textOf(query, field);
  if (value === undefined) return undefined;
  if (!(choices as readonly string[]).includes(value)) throw invalid(field);
  return value as T;
}

function limitOf(query: Record<string, unknown>): number {
  const value = textOf(query, 'limit');
  if (value === undefined) return DEFAULT_LIMIT;
  const limit = Number(value);
  if (!/^\d+$/.test(value) || limit < 1 || limit > MAX_LIMIT) {
    throw invalid('limit');
  }
  return limit;
}

export function parseHistoryQuery(
  query: Record<string, unknown>,
): HistoryQuery {
  const unknown = Object.keys(query).find(
    (name) => !(ALLOWED as readonly string[]).includes(name),
  );
  if (unknown !== undefined) throw invalid(unknown);
  return {
    limit: limitOf(query),
    order: choiceOf(query, 'order', HISTORY_ORDERS) ?? 'desc',
    type: choiceOf(query, 'type', HISTORY_TYPES),
    cursor: cursorOf(query),
  };
}

@Injectable()
export class HistoryQueryPipe implements PipeTransform<
  Record<string, unknown>,
  HistoryQuery
> {
  transform(query: Record<string, unknown>): HistoryQuery {
    return parseHistoryQuery(query);
  }
}
