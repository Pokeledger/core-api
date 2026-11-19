import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  ChangeOfferPipe,
  CreateOfferPipe,
  OfferIdPipe,
  OffersQueryPipe,
  WithdrawQueryPipe,
} from './trade-offer-input.pipes';

function errorsOf(run: () => unknown): Array<{ field: string; code: string }> {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    const body = (error as BadRequestException).getResponse() as {
      code: string;
      errors: Array<{ field: string; code: string }>;
    };
    expect(body.code).toBe('VALIDATION_FAILED');
    return body.errors;
  }
  throw new Error('expected a validation error');
}

describe('CreateOfferPipe', () => {
  const pipe = new CreateOfferPipe();

  it('reads a possession id sent as text (the app) or as a number', () => {
    expect(pipe.transform({ itemId: '12', quantity: 2 })).toEqual({
      itemId: 12,
      quantity: 2,
    });
    expect(pipe.transform({ itemId: 12, quantity: 1 })).toEqual({
      itemId: 12,
      quantity: 1,
    });
  });

  it.each([
    [{ quantity: 1 }, [{ field: 'itemId', code: 'REQUIRED' }]],
    [{ itemId: 'abc', quantity: 1 }, [{ field: 'itemId', code: 'INVALID' }]],
    [{ itemId: '0', quantity: 1 }, [{ field: 'itemId', code: 'INVALID' }]],
    [{ itemId: '1.5', quantity: 1 }, [{ field: 'itemId', code: 'INVALID' }]],
    [
      { itemId: '99999999999', quantity: 1 },
      [{ field: 'itemId', code: 'INVALID' }],
    ],
    [{ itemId: '1' }, [{ field: 'quantity', code: 'REQUIRED' }]],
    [
      { itemId: '1', quantity: 0 },
      [{ field: 'quantity', code: 'NOT_POSITIVE' }],
    ],
    [
      { itemId: '1', quantity: -2 },
      [{ field: 'quantity', code: 'NOT_POSITIVE' }],
    ],
    [
      { itemId: '1', quantity: 1.5 },
      [{ field: 'quantity', code: 'NOT_INTEGER' }],
    ],
    [
      { itemId: '1', quantity: '2' },
      [{ field: 'quantity', code: 'NOT_INTEGER' }],
    ],
    [
      { itemId: '1', quantity: 2147483648 },
      [{ field: 'quantity', code: 'TOO_LARGE' }],
    ],
    [
      { itemId: '1', quantity: 1, userId: 'someone-else' },
      [{ field: 'userId', code: 'INVALID' }],
    ],
  ])('refuses %j with one code per field', (body, expected) => {
    expect(errorsOf(() => pipe.transform(body))).toEqual(expected);
  });

  it('refuses a body that is not an object', () => {
    expect(errorsOf(() => pipe.transform('x'))).toEqual([
      { field: 'body', code: 'INVALID' },
    ]);
  });
});

describe('ChangeOfferPipe', () => {
  const pipe = new ChangeOfferPipe();

  it('reads the new quantity and the revision that was read', () => {
    expect(pipe.transform({ quantity: 3, expectedRevision: 2 })).toEqual({
      quantity: 3,
      expectedRevision: 2,
    });
  });

  it('requires both fields', () => {
    expect(errorsOf(() => pipe.transform({}))).toEqual([
      { field: 'quantity', code: 'REQUIRED' },
      { field: 'expectedRevision', code: 'REQUIRED' },
    ]);
    expect(
      errorsOf(() => pipe.transform({ quantity: 1, expectedRevision: 0 })),
    ).toEqual([{ field: 'expectedRevision', code: 'NOT_POSITIVE' }]);
  });
});

describe('OfferIdPipe', () => {
  const pipe = new OfferIdPipe();

  it('reads an UUID', () => {
    expect(pipe.transform('0F1E2D3C-4B5A-4697-8A9B-0C1D2E3F4A5B')).toBe(
      '0f1e2d3c-4b5a-4697-8a9b-0c1d2e3f4a5b',
    );
  });

  it.each(['abc', '12', '', '0f1e2d3c-4b5a-4697-8a9b', 'x'.repeat(36)])(
    'answers OFFER_NOT_FOUND to %j instead of querying the database',
    (value) => {
      expect(() => pipe.transform(value)).toThrow(NotFoundException);
    },
  );
});

describe('WithdrawQueryPipe', () => {
  const pipe = new WithdrawQueryPipe();

  it('requires the revision that was read', () => {
    expect(pipe.transform({ expectedRevision: '3' })).toBe(3);
    expect(() => pipe.transform({})).toThrow(BadRequestException);
    expect(() => pipe.transform({ expectedRevision: '0' })).toThrow(
      BadRequestException,
    );
    expect(() => pipe.transform({ expectedRevision: 'x' })).toThrow(
      BadRequestException,
    );
    expect(() => pipe.transform({ expectedRevision: ['1', '2'] })).toThrow(
      BadRequestException,
    );
    expect(() => pipe.transform({ expectedRevision: '1', page: '1' })).toThrow(
      BadRequestException,
    );
  });
});

describe('OffersQueryPipe', () => {
  const pipe = new OffersQueryPipe();

  it('defaults to the first page of 20', () => {
    expect(pipe.transform({})).toEqual({ page: 1, pageSize: 20 });
  });

  const OWNER = '0f1e2d3c-4b5a-4697-8a9b-0c1d2e3f4a5b';

  it('reads page, page size and every filter', () => {
    expect(
      pipe.transform({
        page: '2',
        pageSize: '50',
        cardId: 'swsh3-136',
        setId: 'swsh3',
        name: ' eevee ',
        rarity: 'Rare',
        finish: 'reverse',
        nationalPokedexNumber: '133',
        ownerId: OWNER.toUpperCase(),
        matchesMyWishlist: 'true',
      }),
    ).toEqual({
      page: 2,
      pageSize: 50,
      cardId: 'swsh3-136',
      setId: 'swsh3',
      name: 'eevee',
      rarity: 'Rare',
      finish: 'reverse',
      nationalPokedexNumber: 133,
      ownerId: OWNER,
      matchesMyWishlist: true,
    });
  });

  it('does not treat matchesMyWishlist=false as a filter', () => {
    expect(pipe.transform({ matchesMyWishlist: 'false' })).toEqual({
      page: 1,
      pageSize: 20,
    });
  });

  it.each([
    [{ page: '0' }],
    [{ pageSize: '101' }],
    [{ ownerId: '' }],
    [{ ownerId: 'abc' }],
    [{ cardId: '' }],
    [{ name: 'x'.repeat(101) }],
    [{ finish: 'promo' }],
    [{ nationalPokedexNumber: '0' }],
    [{ nationalPokedexNumber: 'abc' }],
    [{ matchesMyWishlist: 'yes' }],
    [{ unknown: '1' }],
  ])('refuses %j with a 400', (query) => {
    expect(() => pipe.transform(query)).toThrow(BadRequestException);
  });
});
