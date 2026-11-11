import {
  BadRequestException,
  Injectable,
  type PipeTransform,
} from '@nestjs/common';

export interface CreateObjectiveInput {
  binderId: number;
  name: string;
  percentCompletion: number;
}

export interface UpdateObjectiveInput {
  binderId?: number;
  name?: string;
  percentCompletion?: number;
}

export interface CreateObjectiveCardInput {
  cardId: string;
  obtained: boolean;
}

export interface UpdateObjectiveCardInput {
  cardId?: string;
  obtained?: boolean;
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

function positiveInteger(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw bad(`${field} must be an integer greater than or equal to 1`);
  }
  return value;
}

function nameOf(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw bad('name must be a non-empty string');
  }
  return value.trim();
}

function percentCompletionOf(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > 100
  ) {
    throw bad('percentCompletion must be an integer between 0 and 100');
  }
  return value;
}

function cardIdOf(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw bad('cardId must be a non-empty string');
  }
  return value.trim();
}

function obtainedOf(value: unknown): boolean {
  if (typeof value !== 'boolean') throw bad('obtained must be a boolean');
  return value;
}

@Injectable()
export class CreateObjectivePipe implements PipeTransform<
  unknown,
  CreateObjectiveInput
> {
  transform(value: unknown): CreateObjectiveInput {
    const body = asObject(value);
    rejectUnknown(body, ['binderId', 'name', 'percentCompletion']);
    return {
      binderId: positiveInteger(body.binderId, 'binderId'),
      name: nameOf(body.name),
      percentCompletion: percentCompletionOf(body.percentCompletion),
    };
  }
}

@Injectable()
export class UpdateObjectivePipe implements PipeTransform<
  unknown,
  UpdateObjectiveInput
> {
  transform(value: unknown): UpdateObjectiveInput {
    const body = asObject(value);
    rejectUnknown(body, ['binderId', 'name', 'percentCompletion']);
    const input: UpdateObjectiveInput = {
      ...(body.binderId === undefined
        ? {}
        : { binderId: positiveInteger(body.binderId, 'binderId') }),
      ...(body.name === undefined ? {} : { name: nameOf(body.name) }),
      ...(body.percentCompletion === undefined
        ? {}
        : { percentCompletion: percentCompletionOf(body.percentCompletion) }),
    };
    if (Object.keys(input).length === 0)
      throw bad('At least one field must be provided');
    return input;
  }
}

@Injectable()
export class CreateObjectiveCardPipe implements PipeTransform<
  unknown,
  CreateObjectiveCardInput
> {
  transform(value: unknown): CreateObjectiveCardInput {
    const body = asObject(value);
    rejectUnknown(body, ['cardId', 'obtained']);
    return {
      cardId: cardIdOf(body.cardId),
      obtained: obtainedOf(body.obtained),
    };
  }
}

@Injectable()
export class UpdateObjectiveCardPipe implements PipeTransform<
  unknown,
  UpdateObjectiveCardInput
> {
  transform(value: unknown): UpdateObjectiveCardInput {
    const body = asObject(value);
    rejectUnknown(body, ['cardId', 'obtained']);
    const input: UpdateObjectiveCardInput = {
      ...(body.cardId === undefined ? {} : { cardId: cardIdOf(body.cardId) }),
      ...(body.obtained === undefined
        ? {}
        : { obtained: obtainedOf(body.obtained) }),
    };
    if (Object.keys(input).length === 0)
      throw bad('At least one field must be provided');
    return input;
  }
}

export interface CreateObjectiveFromSetInput {
  binderId: number;
}

export type GoalKindInput = 'wishlist' | 'set' | 'custom';
export type GoalPriorityInput = 'high' | 'medium' | 'low';

export interface GoalTargetInput {
  cardId: string;
  targetQuantity: number;
  priority: GoalPriorityInput;
}

export interface CreateGoalInput {
  name: string;
  kind: GoalKindInput;
  setId?: string;
  defaultPriority: GoalPriorityInput;
  targets: GoalTargetInput[];
}

export interface UpdateGoalInput {
  name: string;
  targets: GoalTargetInput[];
}

const validationError = (field: string, code: string): never => {
  throw new BadRequestException({
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    errors: [{ field, code }],
  });
};

function goalNameOf(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    return validationError('name', 'REQUIRED');
  }
  const name = value.trim();
  if (name.length > 100) return validationError('name', 'TOO_LONG');
  return name;
}

function goalPriorityOf(value: unknown, field: string): GoalPriorityInput {
  if (value !== 'high' && value !== 'medium' && value !== 'low') {
    return validationError(field, 'INVALID');
  }
  return value;
}

function goalTargetsOf(value: unknown): GoalTargetInput[] {
  if (!Array.isArray(value)) return validationError('targets', 'INVALID');
  return value.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return validationError(`targets[${index}]`, 'INVALID');
    }
    const target = entry as Record<string, unknown>;
    const unknown = Object.keys(target).filter(
      (key) => !['cardId', 'targetQuantity', 'priority'].includes(key),
    );
    if (unknown.length > 0) {
      return validationError(`targets[${index}].${unknown[0]}`, 'INVALID');
    }
    if (typeof target.cardId !== 'string' || !target.cardId.trim()) {
      return validationError(`targets[${index}].cardId`, 'CARD_NOT_FOUND');
    }
    if (typeof target.targetQuantity !== 'number') {
      return validationError(`targets[${index}].targetQuantity`, 'NOT_INTEGER');
    }
    if (!Number.isInteger(target.targetQuantity)) {
      return validationError(`targets[${index}].targetQuantity`, 'NOT_INTEGER');
    }
    if (target.targetQuantity < 1) {
      return validationError(
        `targets[${index}].targetQuantity`,
        'NOT_POSITIVE',
      );
    }
    if (target.targetQuantity > 2_147_483_647) {
      return validationError(`targets[${index}].targetQuantity`, 'TOO_LARGE');
    }
    return {
      cardId: target.cardId.trim(),
      targetQuantity: target.targetQuantity,
      priority: goalPriorityOf(target.priority, `targets[${index}].priority`),
    };
  });
}

@Injectable()
export class CreateGoalPipe implements PipeTransform<unknown, CreateGoalInput> {
  transform(value: unknown): CreateGoalInput {
    const body = asObject(value);
    const unknown = Object.keys(body).filter(
      (key) =>
        !['name', 'kind', 'setId', 'defaultPriority', 'targets'].includes(key),
    );
    if (unknown.length > 0) return validationError(unknown[0], 'INVALID');
    if (
      body.kind !== 'wishlist' &&
      body.kind !== 'set' &&
      body.kind !== 'custom'
    ) {
      return validationError('kind', 'INVALID');
    }
    const setId =
      typeof body.setId === 'string' && body.setId.trim()
        ? body.setId.trim()
        : undefined;
    if (body.kind === 'set' && !setId) {
      return validationError('setId', 'REQUIRED');
    }
    if (body.setId !== undefined && typeof body.setId !== 'string') {
      return validationError('setId', 'NOT_FOUND');
    }
    return {
      name: goalNameOf(body.name),
      kind: body.kind,
      ...(setId === undefined ? {} : { setId }),
      defaultPriority:
        body.defaultPriority === undefined
          ? 'medium'
          : goalPriorityOf(body.defaultPriority, 'defaultPriority'),
      targets: body.targets === undefined ? [] : goalTargetsOf(body.targets),
    };
  }
}

@Injectable()
export class UpdateGoalPipe implements PipeTransform<unknown, UpdateGoalInput> {
  transform(value: unknown): UpdateGoalInput {
    const body = asObject(value);
    const unknown = Object.keys(body).filter(
      (key) => !['name', 'targets'].includes(key),
    );
    if (unknown.length > 0) return validationError(unknown[0], 'INVALID');
    return {
      name: goalNameOf(body.name),
      targets: goalTargetsOf(body.targets),
    };
  }
}

@Injectable()
export class CreateObjectiveFromSetPipe implements PipeTransform<
  unknown,
  CreateObjectiveFromSetInput
> {
  transform(value: unknown): CreateObjectiveFromSetInput {
    const body = asObject(value);

    rejectUnknown(body, ['binderId']);

    return {
      binderId: positiveInteger(body.binderId, 'binderId'),
    };
  }
}
