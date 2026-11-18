import { Injectable, type PipeTransform } from '@nestjs/common';
import {
  MAX_INT4,
  goalNotFound,
  validationFailed,
  type FieldError,
} from '../common/api-errors';
import {
  GOAL_KINDS,
  GOAL_PRIORITIES,
  GOAL_SORTS,
  type GoalKindName,
  type GoalPriorityName,
  type GoalSort,
} from './goal-view';

// Lecture des corps de `POST /goals` et `PATCH /goals/{id}` (docs/api/goals-contract.md).
// Chaque champ invalide donne un `{ field, code }` dans `errors` ; l'application
// traduit `code`, jamais `message`. `targets[i]` : `i` est la position dans `targets`.

export const MAX_GOAL_NAME_LENGTH = 100;
export const DEFAULT_GOAL_PRIORITY: GoalPriorityName = 'medium';

export interface GoalTargetInput {
  cardId: string;
  targetQuantity: number;
  priority: GoalPriorityName;
}

export interface CreateGoalInput {
  name: string;
  kind: GoalKindName;
  setId?: string;
  defaultPriority: GoalPriorityName;
  targets: GoalTargetInput[];
}

export interface UpdateGoalInput {
  name: string;
  targets: GoalTargetInput[];
}

type Body = Record<string, unknown>;

const isOneOf = <T extends string>(
  values: readonly T[],
  value: unknown,
): value is T => typeof value === 'string' && values.includes(value as T);

function bodyOf(value: unknown): Body {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw validationFailed('Body must be a JSON object', [
      { field: 'body', code: 'INVALID' },
    ]);
  }
  return value as Body;
}

function unknownFields(body: Body, allowed: readonly string[]): FieldError[] {
  return Object.keys(body)
    .filter((key) => !allowed.includes(key))
    .map((key) => ({ field: key, code: 'INVALID' }));
}

function nameOf(value: unknown, errors: FieldError[]): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (name === '') errors.push({ field: 'name', code: 'REQUIRED' });
  else if (name.length > MAX_GOAL_NAME_LENGTH) {
    errors.push({ field: 'name', code: 'TOO_LONG' });
  }
  return name;
}

function quantityError(value: unknown): string | undefined {
  if (value === undefined || value === null) return 'REQUIRED';
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    return 'NOT_INTEGER';
  }
  if (value <= 0) return 'NOT_POSITIVE';
  if (value > MAX_INT4) return 'TOO_LARGE';
  return undefined;
}

function targetsOf(value: unknown, errors: FieldError[]): GoalTargetInput[] {
  if (!Array.isArray(value)) {
    errors.push({ field: 'targets', code: 'INVALID' });
    return [];
  }
  const targets: GoalTargetInput[] = [];
  const seen = new Set<string>();
  value.forEach((entry: unknown, index) => {
    const field = (name: string) => `targets[${index}].${name}`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push({ field: `targets[${index}]`, code: 'INVALID' });
      return;
    }
    const target = entry as Body;
    for (const key of Object.keys(target)) {
      if (!['cardId', 'targetQuantity', 'priority'].includes(key)) {
        errors.push({ field: field(key), code: 'INVALID' });
      }
    }
    const cardId =
      typeof target.cardId === 'string' ? target.cardId.trim() : '';
    if (cardId === '') {
      errors.push({ field: field('cardId'), code: 'CARD_NOT_FOUND' });
    } else if (seen.has(cardId)) {
      // RM-GOL-08 : un doublon est refuse, jamais fusionne ni additionne.
      errors.push({ field: field('cardId'), code: 'DUPLICATE_CARD' });
    }
    if (cardId !== '') seen.add(cardId);
    const quantityCode = quantityError(target.targetQuantity);
    if (quantityCode) {
      errors.push({ field: field('targetQuantity'), code: quantityCode });
    }
    if (!isOneOf(GOAL_PRIORITIES, target.priority)) {
      errors.push({ field: field('priority'), code: 'INVALID' });
    }
    if (
      cardId !== '' &&
      !quantityCode &&
      isOneOf(GOAL_PRIORITIES, target.priority)
    ) {
      targets.push({
        cardId,
        targetQuantity: target.targetQuantity as number,
        priority: target.priority,
      });
    }
  });
  return targets;
}

function failIfAny(errors: FieldError[]): void {
  if (errors.length > 0) throw validationFailed('Validation failed', errors);
}

@Injectable()
export class CreateGoalPipe implements PipeTransform<unknown, CreateGoalInput> {
  transform(value: unknown): CreateGoalInput {
    const body = bodyOf(value);
    const errors = unknownFields(body, [
      'name',
      'kind',
      'setId',
      'defaultPriority',
      'targets',
    ]);
    const name = nameOf(body.name, errors);
    const kind = body.kind;
    if (!isOneOf(GOAL_KINDS, kind)) {
      errors.push({ field: 'kind', code: 'INVALID' });
    }
    const setId =
      typeof body.setId === 'string' && body.setId.trim() !== ''
        ? body.setId.trim()
        : undefined;
    if (kind === 'set' && setId === undefined) {
      errors.push({ field: 'setId', code: 'REQUIRED' });
    }
    const defaultPriority = body.defaultPriority ?? DEFAULT_GOAL_PRIORITY;
    if (!isOneOf(GOAL_PRIORITIES, defaultPriority)) {
      errors.push({ field: 'defaultPriority', code: 'INVALID' });
    }
    const targets =
      body.targets === undefined ? [] : targetsOf(body.targets, errors);
    failIfAny(errors);
    return {
      name,
      kind: kind as GoalKindName,
      // `setId` n'a de sens que pour une extension : sinon il est ignore.
      ...(kind === 'set' && setId !== undefined ? { setId } : {}),
      defaultPriority: defaultPriority as GoalPriorityName,
      targets,
    };
  }
}

@Injectable()
export class UpdateGoalPipe implements PipeTransform<unknown, UpdateGoalInput> {
  transform(value: unknown): UpdateGoalInput {
    const body = bodyOf(value);
    const errors = unknownFields(body, ['name', 'targets']);
    const name = nameOf(body.name, errors);
    const targets = targetsOf(body.targets, errors);
    failIfAny(errors);
    return { name, targets };
  }
}

// Un identifiant illisible ou hors des entiers 32 bits ne peut pas etre un objectif
// du compte : 404, comme un objectif inconnu, et non une erreur de base de donnees.
@Injectable()
export class GoalIdPipe implements PipeTransform<string, number> {
  transform(value: string): number {
    const id = /^\d+$/.test(value) ? Number(value) : Number.NaN;
    if (!Number.isSafeInteger(id) || id < 1 || id > MAX_INT4) {
      throw goalNotFound();
    }
    return id;
  }
}

@Injectable()
export class GoalSortPipe implements PipeTransform<
  Record<string, unknown>,
  GoalSort | undefined
> {
  transform(query: Record<string, unknown>): GoalSort | undefined {
    const errors = Object.keys(query)
      .filter((key) => key !== 'sort')
      .map((key) => ({ field: key, code: 'INVALID' }));
    if (query.sort !== undefined && !isOneOf(GOAL_SORTS, query.sort)) {
      errors.push({ field: 'sort', code: 'INVALID' });
    }
    failIfAny(errors);
    return query.sort as GoalSort | undefined;
  }
}
