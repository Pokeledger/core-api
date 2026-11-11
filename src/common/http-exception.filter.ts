import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';

// Format d'erreur commun a tous les services PokeLedger (voir docs/api d'Auth) :
//   { statusCode, code, message }
// `message` est destine au developpeur ; l'application traduit `code`.
const CODES: Readonly<Record<number, string>> = {
  400: 'VALIDATION_FAILED',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  503: 'SERVICE_UNAVAILABLE',
};
const INTERNAL_ERROR_MESSAGE = 'Internal server error.';

interface ErrorBody {
  statusCode: number;
  code: string;
  message: string;
  errors?: Array<{ field: string; code: string }>;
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

function bodyOf(exception: HttpException): ErrorBody {
  const status = exception.getStatus();
  const payload = exception.getResponse();
  const rawErrors =
    payload && typeof payload === 'object'
      ? (payload as { errors?: unknown }).errors
      : undefined;
  const errors = Array.isArray(rawErrors)
    ? rawErrors.filter(
        (error): error is { field: string; code: string } =>
          error !== null &&
          typeof error === 'object' &&
          typeof (error as { field?: unknown }).field === 'string' &&
          typeof (error as { code?: unknown }).code === 'string',
      )
    : undefined;
  const existingCode =
    payload && typeof payload === 'object'
      ? (payload as { code?: unknown }).code
      : undefined;
  return {
    statusCode: status,
    code:
      typeof existingCode === 'string'
        ? existingCode
        : (CODES[status] ?? 'HTTP_ERROR'),
    message: messageOf(payload, exception.message),
    ...(errors && errors.length > 0 ? { errors } : {}),
  };
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    if (exception instanceof HttpException) {
      const body = bodyOf(exception);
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
