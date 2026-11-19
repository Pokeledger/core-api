import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  DirectionQueryPipe,
  PagingQueryPipe,
  SearchQueryPipe,
  SendRequestPipe,
  UuidParam,
} from './friend-input.pipes';
import { friendNotFound } from './friend-errors';

const bodyOf = (error: unknown) =>
  (error as BadRequestException).getResponse() as {
    code: string;
    errors?: { field: string; code: string }[];
  };

const catchError = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    return error;
  }
  throw new Error('no error thrown');
};

describe('friend input pipes', () => {
  describe('SendRequestPipe', () => {
    const pipe = new SendRequestPipe();

    it('keeps the trimmed recipientId', () => {
      expect(pipe.transform({ recipientId: ' abc ' })).toEqual({
        recipientId: 'abc',
      });
    });

    it.each([
      [{}, [{ field: 'recipientId', code: 'REQUIRED' }]],
      [{ recipientId: '  ' }, [{ field: 'recipientId', code: 'REQUIRED' }]],
      [{ recipientId: 5 }, [{ field: 'recipientId', code: 'INVALID' }]],
      [{ recipientId: 'a', extra: 1 }, [{ field: 'extra', code: 'INVALID' }]],
    ])('rejects %j with VALIDATION_FAILED', (input, errors) => {
      const body = bodyOf(catchError(() => pipe.transform(input)));
      expect(body).toMatchObject({ code: 'VALIDATION_FAILED', errors });
    });

    it('rejects a body that is not an object', () => {
      const body = bodyOf(catchError(() => pipe.transform([])));
      expect(body.errors).toEqual([{ field: 'body', code: 'INVALID' }]);
    });
  });

  describe('DirectionQueryPipe', () => {
    const pipe = new DirectionQueryPipe();

    it('reads the direction with the default pagination', () => {
      expect(pipe.transform({ direction: 'incoming' })).toEqual({
        direction: 'incoming',
        page: 1,
        pageSize: 20,
      });
    });

    it.each([{}, { direction: 'sideways' }, { direction: ['incoming'] }])(
      'answers INVALID_QUERY for %j',
      (query) => {
        const body = bodyOf(catchError(() => pipe.transform(query)));
        expect(body).toEqual(
          expect.objectContaining({
            code: 'INVALID_QUERY',
            errors: [{ field: 'direction', code: 'INVALID' }],
          }),
        );
      },
    );

    it('rejects unknown parameters and a page size above 100', () => {
      expect(() => pipe.transform({ direction: 'incoming', foo: '1' })).toThrow(
        BadRequestException,
      );
      expect(() =>
        pipe.transform({ direction: 'incoming', pageSize: '101' }),
      ).toThrow(BadRequestException);
    });
  });

  describe('SearchQueryPipe', () => {
    const pipe = new SearchQueryPipe();

    it('trims the username and defaults to page 1, size 20', () => {
      expect(pipe.transform({ username: '  ond ' })).toEqual({
        username: 'ond',
        page: 1,
        pageSize: 20,
      });
    });

    it('treats a missing username as an empty search', () => {
      expect(pipe.transform({}).username).toBe('');
    });

    it('rejects a repeated parameter and a too long text', () => {
      expect(() => pipe.transform({ username: ['a', 'b'] })).toThrow(
        BadRequestException,
      );
      expect(() => pipe.transform({ username: 'a'.repeat(101) })).toThrow(
        BadRequestException,
      );
    });
  });

  describe('SearchQueryPipe error body', () => {
    it('uses the VALIDATION_FAILED shape with field username', () => {
      const pipe = new SearchQueryPipe();
      for (const query of [{ username: ['a', 'b'] }, { username: 'a'.repeat(101) }]) {
        try {
          pipe.transform(query);
          throw new Error('should have thrown');
        } catch (error) {
          expect((error as BadRequestException).getResponse()).toMatchObject({
            code: 'VALIDATION_FAILED',
            errors: [{ field: 'username', code: 'INVALID' }],
          });
        }
      }
    });
  });

  describe('PagingQueryPipe', () => {
    it('accepts page and pageSize only', () => {
      const pipe = new PagingQueryPipe();
      expect(pipe.transform({ page: '2', pageSize: '30' })).toEqual({
        page: 2,
        pageSize: 30,
      });
      expect(() => pipe.transform({ page: '0' })).toThrow(BadRequestException);
      expect(() => pipe.transform({ x: '1' })).toThrow(BadRequestException);
    });
  });

  describe('UuidParam', () => {
    const pipe = new UuidParam(friendNotFound);

    it('lowercases a UUID and answers 404 for anything else', () => {
      expect(pipe.transform('0F1E2D3C-4B5A-4697-8A9B-0C1D2E3F4A5B')).toBe(
        '0f1e2d3c-4b5a-4697-8a9b-0c1d2e3f4a5b',
      );
      expect(() => pipe.transform('profile-1')).toThrow(NotFoundException);
    });
  });
});
