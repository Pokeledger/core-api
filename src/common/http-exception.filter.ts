import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import type { FieldError } from './api-errors';

// Format d'erreur commun a tous les services PokeLedger (voir docs/api d'Auth) :
//   { statusCode, code, message, errors? }
// `message` est destine au developpeur ; l'application traduit `code`.
// `errors` (400 seulement) donne un `{ field, code }` par champ invalide.
const CODES: Readonly<Record<number, string>> = {
  400: 'VALIDATION_FAILED',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  429: 'TOO_MANY_REQUESTS',
  503: 'SERVICE_UNAVAILABLE',
};
const INTERNAL_ERROR_MESSAGE = 'Internal server error.';

interface ErrorBody {
  statusCode: number;
  code: string;
  message: string;
  errors?: FieldError[];
}

function isFieldError(value: unknown): value is FieldError {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as FieldError).field === 'string' &&
    typeof (value as FieldError).code === 'string'
  );
}

function fieldErrorsOf(payload: unknown): FieldError[] | undefined {
  const errors =
    payload && typeof payload === 'object'
      ? (payload as { errors?: unknown }).errors
      : undefined;
  if (!Array.isArray(errors)) return undefined;
  const valid = errors.filter(isFieldError);
  return valid.length > 0
    ? valid.map(({ field, code }) => ({ field, code }))
    : undefined;
}

function messageOf(payload: unknown, fallback: string): string {
  if (typeof payload === 'string') return payload;
  const message =
    payload && typeof payload === 'object'
      ? (payload as { message?: unknown }).message
      : undefined;
  if (Array.isArray(message)) return message.join('; ');
  return typeof message === 'string' ? message : fallback;
}

// Seules les reponses 429 de Core portent `retryAfterSeconds` ; il va dans l'en-tete, pas dans le corps.
function retryAfterOf(payload: unknown): number | undefined {
  const seconds =
    payload && typeof payload === 'object'
      ? (payload as { retryAfterSeconds?: unknown }).retryAfterSeconds
      : undefined;
  return typeof seconds === 'number' && Number.isInteger(seconds) && seconds > 0
    ? seconds
    : undefined;
}

function bodyOf(exception: HttpException): ErrorBody {
  const status = exception.getStatus();
  const payload = exception.getResponse();
  const existingCode =
    payload && typeof payload === 'object'
      ? (payload as { code?: unknown }).code
      : undefined;
  const errors = fieldErrorsOf(payload);
  return {
    statusCode: status,
    code:
      typeof existingCode === 'string'
        ? existingCode
        : (CODES[status] ?? 'HTTP_ERROR'),
    message: messageOf(payload, exception.message),
    ...(errors ? { errors } : {}),
  };
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    if (exception instanceof HttpException) {
      const body = bodyOf(exception);
      const retryAfter = retryAfterOf(exception.getResponse());
      if (retryAfter !== undefined) {
        response.setHeader('Retry-After', String(retryAfter));
      }
      response.status(body.statusCode).json(body);
      return;
    }
    // Erreur inattendue : le detail reste dans les logs, jamais dans la reponse.
    this.logger.error(
      exception instanceof Error
        ? (exception.stack ?? exception.message)
        : String(exception),
    );
    response.status(500).json({
      statusCode: 500,
      code: 'INTERNAL_ERROR',
      message: INTERNAL_ERROR_MESSAGE,
    } satisfies ErrorBody);
  }
}
