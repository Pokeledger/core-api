import {
  ArgumentsHost,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  cardNotFound,
  catalogVerifyLimitExceeded,
  itemNotFound,
  quantityOverflow,
  validationFailed,
} from './api-errors';
import { ApiExceptionFilter } from './http-exception.filter';

function run(exception: unknown) {
  const sent: {
    status?: number;
    body?: unknown;
    headers?: Record<string, string>;
  } = {};
  const response = {
    status(code: number) {
      sent.status = code;
      return response;
    },
    json(body: unknown) {
      sent.body = body;
      return response;
    },
    setHeader(name: string, value: string) {
      sent.headers = { ...sent.headers, [name]: value };
      return response;
    },
  };
  const host = {
    switchToHttp: () => ({ getResponse: () => response }),
  } as unknown as ArgumentsHost;
  new ApiExceptionFilter().catch(exception, host);
  return sent;
}

describe('ApiExceptionFilter', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it.each([
    [
      new BadRequestException('quantity must be an integer'),
      400,
      'VALIDATION_FAILED',
    ],
    [new UnauthorizedException(), 401, 'UNAUTHORIZED'],
    [new ForbiddenException(), 403, 'FORBIDDEN'],
    [new NotFoundException('Item not found'), 404, 'NOT_FOUND'],
    [new ConflictException('retired'), 409, 'CONFLICT'],
    [new ServiceUnavailableException('down'), 503, 'SERVICE_UNAVAILABLE'],
  ])(
    'formats %p as statusCode, code and message',
    (exception, status, code) => {
      const { status: sentStatus, body } = run(exception);

      expect(sentStatus).toBe(status);
      expect(body).toEqual({
        statusCode: status,
        code,
        message: exception.message,
      });
    },
  );

  it('keeps the body of an exception that already carries a code (session guard)', () => {
    const exception = new HttpException(
      {
        statusCode: 401,
        code: 'UNAUTHORIZED',
        message: 'Authentication required.',
      },
      401,
    );

    expect(run(exception).body).toEqual({
      statusCode: 401,
      code: 'UNAUTHORIZED',
      message: 'Authentication required.',
    });
  });

  it('preserves structured validation field errors for goal requests', () => {
    const exception = new BadRequestException({
      code: 'VALIDATION_FAILED',
      message: 'Validation failed',
      errors: [{ field: 'targets[0].priority', code: 'INVALID' }],
    });

    expect(run(exception).body).toEqual({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      message: 'Validation failed',
      errors: [{ field: 'targets[0].priority', code: 'INVALID' }],
    });
  });

  it('joins a list of messages into one sentence', () => {
    const exception = new BadRequestException({
      message: ['a is wrong', 'b is wrong'],
    });

    expect(run(exception).body).toMatchObject({
      message: 'a is wrong; b is wrong',
    });
  });

  it('answers 500 without leaking the cause of an unexpected error', () => {
    const { status, body } = run(
      new Error('connect ECONNREFUSED 10.0.0.5:5432 password=hunter2'),
    );

    expect(status).toBe(500);
    expect(body).toEqual({
      statusCode: 500,
      code: 'INTERNAL_ERROR',
      message: 'Internal server error.',
    });
  });

  it('logs the unexpected error on the server side', () => {
    const spy = jest.spyOn(Logger.prototype, 'error');

    run(new Error('boom'));

    expect(spy).toHaveBeenCalled();
  });

  it('gives an unmapped HTTP status the generic HTTP_ERROR code', () => {
    const { status, body } = run(new HttpException('teapot', 418));

    expect(status).toBe(418);
    expect(body).toMatchObject({ code: 'HTTP_ERROR' });
  });

  it('passes the field errors of a validation failure through', () => {
    const exception = validationFailed('quantity is invalid', [
      { field: 'quantity', code: 'NOT_POSITIVE' },
    ]);
    expect(run(exception)).toEqual({
      status: 400,
      body: {
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'quantity is invalid',
        errors: [{ field: 'quantity', code: 'NOT_POSITIVE' }],
      },
    });
  });

  it('keeps only well formed field errors and omits an empty list', () => {
    const withJunk = new BadRequestException({
      message: 'x',
      errors: [{ field: 'a', code: 'B', extra: 1 }, { field: 1 }, null],
    });
    expect(run(withJunk).body).toMatchObject({
      errors: [{ field: 'a', code: 'B' }],
    });
    const onlyJunk = new BadRequestException({ message: 'x', errors: [null] });
    expect(run(onlyJunk).body).not.toHaveProperty('errors');
  });

  it.each([
    [cardNotFound(), 404, 'CARD_NOT_FOUND'],
    [itemNotFound(), 404, 'ITEM_NOT_FOUND'],
    [quantityOverflow(), 409, 'QUANTITY_OVERFLOW'],
  ])('answers the specific code %#', (exception, status, code) => {
    expect(run(exception)).toMatchObject({ status, body: { code } });
  });

  it('answers 429 with the usual body and a Retry-After header', () => {
    expect(run(catalogVerifyLimitExceeded(42))).toEqual({
      status: 429,
      body: {
        statusCode: 429,
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many catalog verifications, try again later',
      },
      headers: { 'Retry-After': '42' },
    });
  });

  it('sets no Retry-After header on other errors', () => {
    expect(run(new NotFoundException('x')).headers).toBeUndefined();
  });
});
