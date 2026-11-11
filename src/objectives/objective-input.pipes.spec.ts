import { BadRequestException } from '@nestjs/common';
import {
  CreateGoalPipe,
  CreateObjectiveCardPipe,
  CreateObjectivePipe,
  UpdateGoalPipe,
  UpdateObjectiveCardPipe,
  UpdateObjectivePipe,
} from './objective-input.pipes';

describe('objective input pipes', () => {
  it('validates objective creation fields', () => {
    expect(
      new CreateObjectivePipe().transform({
        binderId: 2,
        name: 'Set complet',
        percentCompletion: 25,
      }),
    ).toEqual({
      binderId: 2,
      name: 'Set complet',
      percentCompletion: 25,
    });
  });

  it('rejects invalid objective completion percentages', () => {
    expect(() =>
      new CreateObjectivePipe().transform({
        binderId: 2,
        name: 'Set complet',
        percentCompletion: 101,
      }),
    ).toThrow(BadRequestException);
  });

  it('requires at least one field when updating an objective', () => {
    expect(() => new UpdateObjectivePipe().transform({})).toThrow(
      BadRequestException,
    );
  });

  it('validates objective card creation fields', () => {
    expect(
      new CreateObjectiveCardPipe().transform({
        cardId: 'swsh3-136',
        obtained: false,
      }),
    ).toEqual({ cardId: 'swsh3-136', obtained: false });
  });

  it('requires an objective card update field', () => {
    expect(() => new UpdateObjectiveCardPipe().transform({})).toThrow(
      BadRequestException,
    );
  });

  it('validates the frontend goal contract and applies defaults', () => {
    expect(
      new CreateGoalPipe().transform({
        name: '  Ma wishlist  ',
        kind: 'wishlist',
        targets: [
          { cardId: 'sv3pt5-133', targetQuantity: 2, priority: 'high' },
        ],
      }),
    ).toEqual({
      name: 'Ma wishlist',
      kind: 'wishlist',
      defaultPriority: 'medium',
      targets: [{ cardId: 'sv3pt5-133', targetQuantity: 2, priority: 'high' }],
    });
  });

  it('requires a set id for set goals', () => {
    expect(() =>
      new CreateGoalPipe().transform({
        name: 'Set',
        kind: 'set',
      }),
    ).toThrow(BadRequestException);
  });

  it('rejects invalid target quantities and priorities with contract errors', () => {
    try {
      new CreateGoalPipe().transform({
        name: 'Set',
        kind: 'custom',
        targets: [
          { cardId: 'sv3pt5-133', targetQuantity: 0, priority: 'high' },
        ],
      });
      throw new Error('Expected validation to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'VALIDATION_FAILED',
        errors: [{ field: 'targets[0].targetQuantity', code: 'NOT_POSITIVE' }],
      });
    }
  });

  it('requires name and targets when updating a goal', () => {
    expect(() => new UpdateGoalPipe().transform({ name: 'Wishlist' })).toThrow(
      BadRequestException,
    );
  });
});
