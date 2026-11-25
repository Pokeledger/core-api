import {
  BadRequestException,
  Injectable,
  type PipeTransform,
} from '@nestjs/common';
import { MAX_INT4, validationFailed } from '../common/api-errors';
import { MAX_NAME_LENGTH } from '../cards/card-criteria';
import { integerOf, rejectUnknownQuery, textOf } from '../common/query-params';

export interface CreateBinderInput {
  name: string;
  complete: boolean;
  color?: string | null;
}

export interface UpdateBinderInput {
  name?: string;
  complete?: boolean;
  color?: string | null;
  expectedRevision?: number;
}

export interface BinderFilters {
  name?: string;
  cardId?: string;
}

const bad = (message: string) => new BadRequestException(message);
const MAX_BINDER_NAME_LENGTH = 100;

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

function nameOf(value: unknown): string {
  if (value !== null && value !== undefined && typeof value !== 'string') {
    throw bad('name must be a non-empty string');
  }
  const name = value?.trim();
  if (!name) {
    throw validationFailed('name must be a non-empty string', [
      { field: 'name', code: 'REQUIRED' },
    ]);
  }
  if (name.length > MAX_BINDER_NAME_LENGTH) {
    throw validationFailed(
      `name must be at most ${MAX_BINDER_NAME_LENGTH} characters`,
      [{ field: 'name', code: 'TOO_LONG' }],
    );
  }
  return name;
}

function completeOf(value: unknown): boolean {
  if (typeof value !== 'boolean') throw bad('complete must be a boolean');
  return value;
}

function colorOf(value: unknown): string | null {
  if (value === null) return null;
  if (
    typeof value !== 'string' ||
    value.length !== 7 ||
    !/^#[0-9a-f]{6}$/i.test(value)
  ) {
    throw bad('color must be a #RRGGBB string or null');
  }
  return value.toUpperCase();
}

// Revision lue par le client dans un detail v2. Absente : ecriture historique, sans controle.
function expectedRevisionOf(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > MAX_INT4
  ) {
    throw validationFailed('expectedRevision must be a non-negative int32', [
      { field: 'expectedRevision', code: 'INVALID' },
    ]);
  }
  return value;
}

@Injectable()
export class CreateBinderPipe implements PipeTransform<
  unknown,
  CreateBinderInput
> {
  transform(value: unknown): CreateBinderInput {
    const body = asObject(value);
    rejectUnknown(body, ['name', 'complete', 'color']);
    return {
      name: nameOf(body.name),
      complete: body.complete === undefined ? false : completeOf(body.complete),
      ...(body.color === undefined ? {} : { color: colorOf(body.color) }),
    };
  }
}

@Injectable()
export class UpdateBinderPipe implements PipeTransform<
  unknown,
  UpdateBinderInput
> {
  transform(value: unknown): UpdateBinderInput {
    const body = asObject(value);
    rejectUnknown(body, ['name', 'complete', 'color', 'expectedRevision']);
    const input: UpdateBinderInput = {
      ...(body.name === undefined ? {} : { name: nameOf(body.name) }),
      ...(body.color === undefined ? {} : { color: colorOf(body.color) }),
      ...(body.complete === undefined
        ? {}
        : { complete: completeOf(body.complete) }),
    };
    if (Object.keys(input).length === 0)
      throw bad('At least one field must be provided');
    return body.expectedRevision === undefined
      ? input
      : {
          ...input,
          expectedRevision: expectedRevisionOf(body.expectedRevision),
        };
  }
}

// Un classeur ne porte jamais de quantite (RM-BND-10) : seul `itemId` est accepte.
@Injectable()
export class LinkItemPipe implements PipeTransform<
  unknown,
  { itemId: number; expectedRevision?: number }
> {
  transform(value: unknown): { itemId: number; expectedRevision?: number } {
    const body = asObject(value);
    rejectUnknown(body, ['itemId', 'expectedRevision']);
    const { itemId } = body;
    if (typeof itemId !== 'number' || !Number.isInteger(itemId) || itemId < 1) {
      throw bad('itemId must be an integer greater than or equal to 1');
    }
    return body.expectedRevision === undefined
      ? { itemId }
      : {
          itemId,
          expectedRevision: expectedRevisionOf(body.expectedRevision),
        };
  }
}

@Injectable()
export class MoveItemPipe implements PipeTransform<
  unknown,
  { position: number }
> {
  transform(value: unknown): { position: number } {
    const body = asObject(value);
    rejectUnknown(body, ['position']);
    const { position } = body;
    if (
      typeof position !== 'number' ||
      !Number.isInteger(position) ||
      position < 0
    ) {
      throw bad('position must be an integer greater than or equal to 0');
    }
    return { position };
  }
}

@Injectable()
export class BinderFiltersPipe implements PipeTransform<
  Record<string, unknown>,
  BinderFilters
> {
  transform(query: Record<string, unknown>): BinderFilters {
    rejectUnknownQuery(query, ['name', 'cardId']);
    return {
      ...(query.name === undefined
        ? {}
        : { name: textOf(query.name, 'name', MAX_NAME_LENGTH) }),
      ...(query.cardId === undefined
        ? {}
        : { cardId: textOf(query.cardId, 'cardId') }),
    };
  }
}

export interface BinderOrderInput {
  entryIds: number[];
  expectedRevision: number;
}

export const invalidOrder = () =>
  new BadRequestException({
    statusCode: 400,
    code: 'INVALID_ORDER',
    message: 'entryIds must contain every binder entry exactly once',
    errors: [{ field: 'entryIds', code: 'INVALID' }],
  });

@Injectable()
export class BinderOrderPipe implements PipeTransform<
  unknown,
  BinderOrderInput
> {
  transform(value: unknown): BinderOrderInput {
    const body = asObject(value);
    rejectUnknown(body, ['entryIds', 'expectedRevision']);
    const expectedRevision = expectedRevisionOf(body.expectedRevision);
    const ids: unknown = body.entryIds;
    if (!Array.isArray(ids)) throw invalidOrder();
    const entryIds = ids.map((id: unknown) => {
      if (
        typeof id !== 'string' ||
        !/^[1-9]\d{0,9}$/.test(id) ||
        Number(id) > MAX_INT4
      )
        throw invalidOrder();
      return Number(id);
    });
    if (new Set(entryIds).size !== entryIds.length) throw invalidOrder();
    return { entryIds, expectedRevision };
  }
}

// DELETE n'a pas de corps : la revision attendue voyage dans `?expectedRevision=`.
@Injectable()
export class ExpectedRevisionQueryPipe implements PipeTransform<
  Record<string, unknown>,
  { expectedRevision?: number }
> {
  transform(query: Record<string, unknown>): { expectedRevision?: number } {
    rejectUnknownQuery(query, ['expectedRevision']);
    return query.expectedRevision === undefined
      ? {}
      : {
          expectedRevision: integerOf(
            query.expectedRevision,
            'expectedRevision',
            0,
            MAX_INT4,
          ),
        };
  }
}
