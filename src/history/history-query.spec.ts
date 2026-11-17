import { BadRequestException } from '@nestjs/common';
import { parseHistoryQuery } from './history-query';

function failureOf(query: Record<string, unknown>) {
  try {
    parseHistoryQuery(query);
  } catch (error) {
    return error as BadRequestException;
  }
  return undefined;
}

describe('parseHistoryQuery (docs/api/history.md)', () => {
  it('defaults to 20 events, newest first, every type, from the start', () => {
    expect(parseHistoryQuery({})).toEqual({
      limit: 20,
      order: 'desc',
      type: undefined,
      cursor: undefined,
    });
  });

  it('reads limit, type, order and cursor', () => {
    expect(
      parseHistoryQuery({
        limit: '50',
        type: 'removal',
        order: 'asc',
        cursor: 'abc',
      }),
    ).toEqual({ limit: 50, type: 'removal', order: 'asc', cursor: 'abc' });
  });

  it.each(['acquisition', 'removal', 'correction', 'import'])(
    'accepts the type %s',
    (type) => {
      expect(parseHistoryQuery({ type }).type).toBe(type);
    },
  );

  it.each([
    ['limit 0', { limit: '0' }],
    ['limit 51', { limit: '51' }],
    ['a limit that is not a number', { limit: 'beaucoup' }],
    ['a negative limit', { limit: '-1' }],
    ['a decimal limit', { limit: '2.5' }],
    ['an unknown type', { type: 'RETRAIT' }],
    ['an unknown order', { order: 'up' }],
    ['a repeated parameter', { limit: ['1', '2'] }],
    ['an empty type', { type: '' }],
    ['an unknown parameter', { page: '2' }],
  ])('answers 400 INVALID_QUERY for %s', (_label, query) => {
    const failure = failureOf(query);

    expect(failure).toBeInstanceOf(BadRequestException);
    expect(failure?.getResponse()).toMatchObject({ code: 'INVALID_QUERY' });
  });

  it.each(['', '   '])(
    'answers 400 INVALID_CURSOR, not INVALID_QUERY, for an empty cursor (%j)',
    (cursor) => {
      const failure = failureOf({ cursor });

      expect(failure).toBeInstanceOf(BadRequestException);
      expect(failure?.getResponse()).toMatchObject({ code: 'INVALID_CURSOR' });
    },
  );

  it('names the guilty parameter in errors', () => {
    expect(failureOf({ limit: '99' })?.getResponse()).toMatchObject({
      errors: [{ field: 'limit', code: 'INVALID' }],
    });
  });
});
