import {
  BadRequestException,
  Injectable,
  type PipeTransform,
} from '@nestjs/common';

export interface CreateBinderInput {
  name: string;
  complete: boolean;
}

export interface UpdateBinderInput {
  name?: string;
  complete?: boolean;
}

export interface BinderFilters {
  name?: string;
}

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

function nameOf(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw bad('name must be a non-empty string');
  }
  return value.trim();
}

function completeOf(value: unknown): boolean {
  if (typeof value !== 'boolean') throw bad('complete must be a boolean');
  return value;
}

@Injectable()
export class CreateBinderPipe implements PipeTransform<
  unknown,
  CreateBinderInput
> {
  transform(value: unknown): CreateBinderInput {
    const body = asObject(value);
    rejectUnknown(body, ['name', 'complete']);
    return { name: nameOf(body.name), complete: completeOf(body.complete) };
  }
}

@Injectable()
export class UpdateBinderPipe implements PipeTransform<
  unknown,
  UpdateBinderInput
> {
  transform(value: unknown): UpdateBinderInput {
    const body = asObject(value);
    rejectUnknown(body, ['name', 'complete']);
    const input: UpdateBinderInput = {
      ...(body.name === undefined ? {} : { name: nameOf(body.name) }),
      ...(body.complete === undefined
        ? {}
        : { complete: completeOf(body.complete) }),
    };
    if (Object.keys(input).length === 0)
      throw bad('At least one field must be provided');
    return input;
  }
}

// Un classeur ne porte jamais de quantite (RM-BND-10) : seul `itemId` est accepte.
@Injectable()
export class LinkItemPipe implements PipeTransform<
  unknown,
  { itemId: number }
> {
  transform(value: unknown): { itemId: number } {
    const body = asObject(value);
    rejectUnknown(body, ['itemId']);
    const { itemId } = body;
    if (typeof itemId !== 'number' || !Number.isInteger(itemId) || itemId < 1) {
      throw bad('itemId must be an integer greater than or equal to 1');
    }
    return { itemId };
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
    const unknown = Object.keys(query).filter((name) => name !== 'name');
    if (unknown.length > 0)
      throw bad(`Unknown query parameter: ${unknown.join(', ')}`);
    if (query.name === undefined) return {};
    if (typeof query.name !== 'string' || !query.name.trim()) {
      throw bad('Query parameter name must be a non-empty string');
    }
    return { name: query.name.trim() };
  }
}
