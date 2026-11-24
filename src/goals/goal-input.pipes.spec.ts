import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  CreateGoalPipe,
  GoalIdPipe,
  GoalSortPipe,
  UpdateGoalPipe,
} from './goal-input.pipes';

const target = { cardId: 'sv1-1', targetQuantity: 1, priority: 'high' };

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

describe('CreateGoalPipe', () => {
  const pipe = new CreateGoalPipe();

  it('reads a full request and trims the name', () => {
    expect(
      pipe.transform({
        name: '  Ma wishlist ',
        kind: 'wishlist',
        defaultPriority: 'low',
        targets: [target],
      }),
    ).toEqual({
      name: 'Ma wishlist',
      kind: 'wishlist',
      defaultPriority: 'low',
      targets: [target],
    });
  });

  it('defaults the priority to medium and the targets to none', () => {
    expect(pipe.transform({ name: 'x', kind: 'custom' })).toEqual({
      name: 'x',
      kind: 'custom',
      defaultPriority: 'medium',
      targets: [],
    });
  });

  it('keeps setId for a set goal and ignores it otherwise', () => {
    expect(
      pipe.transform({ name: 'x', kind: 'set', setId: 'sv1' }),
    ).toMatchObject({
      setId: 'sv1',
    });
    expect(
      pipe.transform({ name: 'x', kind: 'wishlist', setId: 'sv1' }),
    ).not.toHaveProperty('setId');
  });

  it.each([
    [{ name: '', kind: 'custom' }, [{ field: 'name', code: 'REQUIRED' }]],
    [{ name: '   ', kind: 'custom' }, [{ field: 'name', code: 'REQUIRED' }]],
    [{ kind: 'custom' }, [{ field: 'name', code: 'REQUIRED' }]],
    [
      { name: 'x'.repeat(101), kind: 'custom' },
      [{ field: 'name', code: 'TOO_LONG' }],
    ],
    [{ name: 'x', kind: 'bad' }, [{ field: 'kind', code: 'INVALID' }]],
    [{ name: 'x' }, [{ field: 'kind', code: 'INVALID' }]],
    [{ name: 'x', kind: 'set' }, [{ field: 'setId', code: 'REQUIRED' }]],
    [
      { name: 'x', kind: 'custom', defaultPriority: 'Haute' },
      [{ field: 'defaultPriority', code: 'INVALID' }],
    ],
    [
      { name: 'x', kind: 'custom', targets: 'nope' },
      [{ field: 'targets', code: 'INVALID' }],
    ],
    [
      { name: 'x', kind: 'custom', extra: 1 },
      [{ field: 'extra', code: 'INVALID' }],
    ],
  ])('refuses %j', (body, expected) => {
    expect(errorsOf(() => pipe.transform(body))).toEqual(expected);
  });

  it('gives one code per invalid field, with the position in targets', () => {
    const errors = errorsOf(() =>
      pipe.transform({
        name: '',
        kind: 'custom',
        targets: [
          { cardId: '', targetQuantity: 1, priority: 'high' },
          { cardId: 'a', targetQuantity: 0, priority: 'Haute' },
          { cardId: 'a', targetQuantity: 1, priority: 'low' },
          { cardId: 'b', targetQuantity: 1.5, priority: 'low' },
          { cardId: 'c', priority: 'low' },
          { cardId: 'd', targetQuantity: 2147483648, priority: 'low' },
          { cardId: 'e', targetQuantity: 1, priority: 'low', note: 'x' },
          'oops',
        ],
      }),
    );

    expect(errors).toEqual([
      { field: 'name', code: 'REQUIRED' },
      { field: 'targets[0].cardId', code: 'CARD_NOT_FOUND' },
      { field: 'targets[1].targetQuantity', code: 'NOT_POSITIVE' },
      { field: 'targets[1].priority', code: 'INVALID' },
      { field: 'targets[2].cardId', code: 'DUPLICATE_CARD' },
      { field: 'targets[3].targetQuantity', code: 'NOT_INTEGER' },
      { field: 'targets[4].targetQuantity', code: 'REQUIRED' },
      { field: 'targets[5].targetQuantity', code: 'TOO_LARGE' },
      { field: 'targets[6].note', code: 'INVALID' },
      { field: 'targets[7]', code: 'INVALID' },
    ]);
  });

  it('says CARD_NOT_FOUND, never DUPLICATE_CARD, for several entries without a cardId', () => {
    const errors = errorsOf(() =>
      pipe.transform({
        name: 'Ma wishlist',
        kind: 'custom',
        targets: [
          { cardId: '', targetQuantity: 1, priority: 'high' },
          { cardId: '', targetQuantity: 1, priority: 'high' },
          { targetQuantity: 1, priority: 'high' },
        ],
      }),
    );

    expect(errors).toEqual([
      { field: 'targets[0].cardId', code: 'CARD_NOT_FOUND' },
      { field: 'targets[1].cardId', code: 'CARD_NOT_FOUND' },
      { field: 'targets[2].cardId', code: 'CARD_NOT_FOUND' },
    ]);
  });

  it('refuses a body that is not an object', () => {
    expect(errorsOf(() => pipe.transform([]))).toEqual([
      { field: 'body', code: 'INVALID' },
    ]);
  });
});

describe('UpdateGoalPipe', () => {
  const pipe = new UpdateGoalPipe();

  it('reads the name and the whole list of targets', () => {
    expect(pipe.transform({ name: ' Neuf ', targets: [target] })).toEqual({
      name: 'Neuf',
      targets: [target],
    });
    expect(pipe.transform({ name: 'x', targets: [] }).targets).toEqual([]);
  });

  it('requires targets and refuses the kind and the set', () => {
    expect(errorsOf(() => pipe.transform({ name: 'x' }))).toEqual([
      { field: 'targets', code: 'INVALID' },
    ]);
    expect(
      errorsOf(() => pipe.transform({ name: 'x', targets: [], kind: 'set' })),
    ).toEqual([{ field: 'kind', code: 'INVALID' }]);
  });
});

describe('GoalIdPipe', () => {
  const pipe = new GoalIdPipe();

  it('reads a positive integer', () => {
    expect(pipe.transform('12')).toBe(12);
  });

  it.each(['abc', '0', '-1', '1.5', '99999999999', '', '1e3'])(
    'answers GOAL_NOT_FOUND to %j instead of querying the database',
    (value) => {
      expect(() => pipe.transform(value)).toThrow(NotFoundException);
    },
  );
});

describe('GoalSortPipe', () => {
  const pipe = new GoalSortPipe();

  it('accepts no sort or sort=number', () => {
    expect(pipe.transform({})).toBeUndefined();
    expect(pipe.transform({ sort: 'number' })).toBe('number');
  });

  it('refuses another sort and unknown parameters', () => {
    expect(errorsOf(() => pipe.transform({ sort: 'name' }))).toEqual([
      { field: 'sort', code: 'INVALID' },
    ]);
    expect(errorsOf(() => pipe.transform({ page: '1' }))).toEqual([
      { field: 'page', code: 'INVALID' },
    ]);
  });
});
