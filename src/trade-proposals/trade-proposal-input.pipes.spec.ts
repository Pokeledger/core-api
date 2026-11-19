import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  CreateProposalPipe,
  ExpectedRevisionPipe,
  ProposalIdPipe,
  ProposalsQueryPipe,
} from './trade-proposal-input.pipes';

const OFFER = '0f1e2d3c-4b5a-4697-8a9b-0c1d2e3f4a5b';

const errorsOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return (error as BadRequestException).getResponse() as {
      code: string;
      errors?: { field: string; code: string }[];
    };
  }
  return 'no error';
};

describe('CreateProposalPipe', () => {
  const pipe = new CreateProposalPipe();

  it('reads a simple request, with no cards in return', () => {
    expect(pipe.transform({ offerId: OFFER, quantity: 2 })).toEqual({
      offerId: OFFER,
      quantity: 2,
      offeredItems: [],
    });
  });

  it('reads cards in return; itemId may be text or a number', () => {
    expect(
      pipe.transform({
        offerId: OFFER.toUpperCase(),
        quantity: 1,
        offeredItems: [
          { itemId: '12', quantity: 2 },
          { itemId: 13, quantity: 1 },
        ],
      }),
    ).toEqual({
      offerId: OFFER,
      quantity: 1,
      offeredItems: [
        { itemId: 12, quantity: 2 },
        { itemId: 13, quantity: 1 },
      ],
    });
  });

  it('keeps an unreadable itemId as null (a possession that cannot exist)', () => {
    expect(
      pipe.transform({
        offerId: OFFER,
        quantity: 1,
        offeredItems: [{ itemId: 'abc', quantity: 1 }],
      }).offeredItems,
    ).toEqual([{ itemId: null, quantity: 1 }]);
  });

  it.each([
    [{ offerId: OFFER }, 'quantity', 'REQUIRED'],
    [{ offerId: OFFER, quantity: 0 }, 'quantity', 'NOT_POSITIVE'],
    [{ offerId: OFFER, quantity: 1.5 }, 'quantity', 'NOT_INTEGER'],
    [{ offerId: OFFER, quantity: 2 ** 31 }, 'quantity', 'TOO_LARGE'],
    [{ quantity: 1 }, 'offerId', 'REQUIRED'],
    [{ offerId: 7, quantity: 1 }, 'offerId', 'INVALID'],
    [{ offerId: OFFER, quantity: 1, extra: 1 }, 'extra', 'INVALID'],
    [
      { offerId: OFFER, quantity: 1, offeredItems: 'x' },
      'offeredItems',
      'INVALID',
    ],
    [
      {
        offerId: OFFER,
        quantity: 1,
        offeredItems: [{ itemId: '1', quantity: 0 }],
      },
      'offeredItems',
      'INVALID',
    ],
    [
      {
        offerId: OFFER,
        quantity: 1,
        offeredItems: [{ itemId: '1', quantity: 1.5 }],
      },
      'offeredItems',
      'INVALID',
    ],
    [
      {
        offerId: OFFER,
        quantity: 1,
        offeredItems: [
          { itemId: '1', quantity: 1 },
          { itemId: 1, quantity: 2 },
        ],
      },
      'offeredItems',
      'INVALID',
    ],
    [
      {
        offerId: OFFER,
        quantity: 1,
        offeredItems: [
          { itemId: '01', quantity: 1 },
          { itemId: 1, quantity: 2 },
        ],
      },
      'offeredItems',
      'INVALID',
    ],
    [
      { offerId: OFFER, quantity: 1, offeredItems: [null] },
      'offeredItems',
      'INVALID',
    ],
  ])('refuses %j with %s %s', (body, field, code) => {
    expect(errorsOf(() => pipe.transform(body))).toEqual(
      expect.objectContaining({
        code: 'VALIDATION_FAILED',
        errors: expect.arrayContaining([{ field, code }]),
      }),
    );
  });

  it('refuses a body that is not an object', () => {
    expect(errorsOf(() => pipe.transform([]))).toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });
});

describe('ExpectedRevisionPipe', () => {
  const pipe = new ExpectedRevisionPipe();

  it('reads the revision', () => {
    expect(pipe.transform({ expectedRevision: 3 })).toBe(3);
  });

  it.each([
    {},
    { expectedRevision: 0 },
    { expectedRevision: '1' },
    { expectedRevision: 1, x: 1 },
  ])('refuses %j', (body) => {
    expect(errorsOf(() => pipe.transform(body))).toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });
});

describe('ProposalIdPipe', () => {
  it('lowercases a UUID and answers 404 PROPOSAL_NOT_FOUND to anything else', () => {
    const pipe = new ProposalIdPipe();
    expect(pipe.transform(OFFER.toUpperCase())).toBe(OFFER);
    expect(() => pipe.transform('12')).toThrow(NotFoundException);
  });
});

describe('ProposalsQueryPipe', () => {
  const pipe = new ProposalsQueryPipe();

  it('defaults the page and keeps direction and status', () => {
    expect(pipe.transform({ direction: 'incoming' })).toEqual({
      direction: 'incoming',
      page: 1,
      pageSize: 20,
    });
    expect(
      pipe.transform({
        direction: 'outgoing',
        status: 'completed',
        page: '2',
        pageSize: '5',
      }),
    ).toEqual({
      direction: 'outgoing',
      status: 'completed',
      page: 2,
      pageSize: 5,
    });
  });

  it.each([
    {},
    { direction: 'sideways' },
    { direction: 'incoming', status: 'done' },
    { direction: 'incoming', page: '0' },
    { direction: 'incoming', pageSize: '101' },
    { direction: 'incoming', other: '1' },
    { direction: ['incoming', 'outgoing'] },
  ])('refuses %j with 400', (query) => {
    expect(() => pipe.transform(query)).toThrow(BadRequestException);
  });
});
