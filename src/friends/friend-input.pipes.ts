import {
  BadRequestException,
  Injectable,
  type PipeTransform,
} from '@nestjs/common';
import { readPagination } from '../cards/card-criteria';
import { validationFailed, type FieldError } from '../common/api-errors';
import { rejectUnknownQuery } from '../common/query-params';

// Lecture des routes amis et profils (docs/api/trades-contract.md, social-contract.md).

export interface Paging {
  page: number;
  pageSize: number;
}

export type Direction = 'incoming' | 'outgoing';

const MAX_SEARCH_LENGTH = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value: string) => UUID.test(value);

// Un identifiant qui n'est pas un UUID ne peut designer aucun compte ni aucune demande : on
// repond comme pour un inconnu (404), jamais par une erreur de base de donnees.
export class UuidParam implements PipeTransform<string, string> {
  constructor(private readonly notFound: () => Error) {}

  transform(value: string): string {
    if (!isUuid(value)) throw this.notFound();
    return value.toLowerCase();
  }
}

@Injectable()
export class PagingQueryPipe implements PipeTransform<
  Record<string, unknown>,
  Paging
> {
  transform(query: Record<string, unknown>): Paging {
    rejectUnknownQuery(query, ['page', 'pageSize']);
    return readPagination(query);
  }
}

// `GET /friend-requests?direction=incoming|outgoing` : le mock de l'application repond
// `400 INVALID_QUERY` avec `errors:[{field,code:'INVALID'}]` quand `direction` est mauvais.
@Injectable()
export class DirectionQueryPipe implements PipeTransform<
  Record<string, unknown>,
  Paging & { direction: Direction }
> {
  transform(query: Record<string, unknown>): Paging & { direction: Direction } {
    rejectUnknownQuery(query, ['direction', 'page', 'pageSize']);
    const direction = query.direction;
    if (direction !== 'incoming' && direction !== 'outgoing') {
      throw new BadRequestException({
        code: 'INVALID_QUERY',
        message: 'Query parameter direction must be incoming or outgoing',
        errors: [{ field: 'direction', code: 'INVALID' }],
      });
    }
    return { direction, ...readPagination(query) };
  }
}

// `GET /profiles?username=` : une recherche vide (ou absente) ne renvoie rien, sans erreur.
@Injectable()
export class SearchQueryPipe implements PipeTransform<
  Record<string, unknown>,
  Paging & { username: string }
> {
  transform(query: Record<string, unknown>) {
    rejectUnknownQuery(query, ['username', 'page', 'pageSize']);
    const raw = query.username ?? '';
    if (typeof raw !== 'string' || raw.trim().length > MAX_SEARCH_LENGTH) {
      throw validationFailed(
        `Query parameter username must be a single string of at most ${MAX_SEARCH_LENGTH} characters`,
        [{ field: 'username', code: 'INVALID' }],
      );
    }
    return { username: raw.trim(), ...readPagination(query) };
  }
}

// Corps de `POST /friend-requests` : `{ recipientId }`.
@Injectable()
export class SendRequestPipe implements PipeTransform<
  unknown,
  { recipientId: string }
> {
  transform(value: unknown): { recipientId: string } {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw validationFailed('Body must be a JSON object', [
        { field: 'body', code: 'INVALID' },
      ]);
    }
    const body = value as Record<string, unknown>;
    const errors: FieldError[] = Object.keys(body)
      .filter((key) => key !== 'recipientId')
      .map((key) => ({ field: key, code: 'INVALID' }));
    const { recipientId } = body;
    if (recipientId === undefined || recipientId === null) {
      errors.push({ field: 'recipientId', code: 'REQUIRED' });
    } else if (typeof recipientId !== 'string') {
      errors.push({ field: 'recipientId', code: 'INVALID' });
    } else if (recipientId.trim() === '') {
      errors.push({ field: 'recipientId', code: 'REQUIRED' });
    }
    if (errors.length > 0) throw validationFailed('Validation failed', errors);
    return { recipientId: (recipientId as string).trim() };
  }
}
