import { BadRequestException } from '@nestjs/common';

// Lecture stricte des parametres de requete : une valeur absente n'est pas un
// critere, une valeur presente mais invalide est refusee (400), jamais ignoree.

export const badRequest = (message: string) => new BadRequestException(message);

export function rejectUnknownQuery(
  query: Record<string, unknown>,
  allowed: readonly string[],
): void {
  const unknown = Object.keys(query).filter((name) => !allowed.includes(name));
  if (unknown.length > 0) {
    throw badRequest(`Unknown query parameter: ${unknown.join(', ')}`);
  }
}

export function textOf(
  value: unknown,
  name: string,
  maxLength?: number,
): string {
  if (typeof value !== 'string') {
    throw badRequest(`Query parameter ${name} must be a single string`);
  }
  const text = value.trim();
  if (!text) {
    throw badRequest(`Query parameter ${name} must be a non-empty string`);
  }
  if (maxLength !== undefined && text.length > maxLength) {
    throw badRequest(
      `Query parameter ${name} must be at most ${maxLength} characters`,
    );
  }
  return text;
}

export function integerOf(
  value: unknown,
  name: string,
  min: number,
  max?: number,
): number {
  const text = textOf(value, name);
  const number = Number(text);
  if (
    !/^\d+$/.test(text) ||
    !Number.isSafeInteger(number) ||
    number < min ||
    (max !== undefined && number > max)
  ) {
    throw badRequest(
      `Query parameter ${name} must be an integer between ${min} and ${max ?? 'infinity'}`,
    );
  }
  return number;
}

export function oneOf<T extends string>(
  value: unknown,
  name: string,
  allowed: readonly T[],
): T {
  const text = textOf(value, name);
  if (!(allowed as readonly string[]).includes(text)) {
    throw badRequest(
      `Query parameter ${name} must be one of: ${allowed.join(', ')}`,
    );
  }
  return text as T;
}
