import { BadRequestException } from '@nestjs/common';
import {
  BinderFiltersPipe,
  ExpectedRevisionQueryPipe,
  CreateBinderPipe,
  LinkItemPipe,
  MoveItemPipe,
  UpdateBinderPipe,
} from './binder-input.pipes';

describe('CreateBinderPipe', () => {
  const pipe = new CreateBinderPipe();

  it('trims the name and keeps complete', () => {
    expect(pipe.transform({ name: ' Mes Évoli ', complete: false })).toEqual({
      name: 'Mes Évoli',
      complete: false,
    });
  });

  it('defaults complete and normalizes a custom color', () => {
    expect(pipe.transform({ name: 'A', color: '#123abc' })).toEqual({
      name: 'A',
      complete: false,
      color: '#123ABC',
    });
  });

  it('accepts a name of exactly 100 characters after trimming', () => {
    const name = 'x'.repeat(100);
    expect(pipe.transform({ name: ` ${name} ` }).name).toBe(name);
  });

  it.each([
    ['an empty name', { name: ' ', complete: false }],
    ['a trailing newline in the color', { name: 'A', color: '#123ABC\n' }],
    ['a non boolean complete', { name: 'A', complete: 'no' }],
    ['an unknown field', { name: 'A', complete: false, userId: 'x' }],
    ['a body that is not an object', null],
  ])('rejects %s', (_label, body) => {
    expect(() => pipe.transform(body)).toThrow(BadRequestException);
  });
});

describe('UpdateBinderPipe', () => {
  const pipe = new UpdateBinderPipe();

  it('accepts a partial body', () => {
    expect(pipe.transform({ complete: true })).toEqual({ complete: true });
  });

  it.each([
    ['an empty body', {}],
    ['an empty name', { name: '' }],
    ['an unknown field', { owner: 'x' }],
  ])('rejects %s', (_label, body) => {
    expect(() => pipe.transform(body)).toThrow(BadRequestException);
  });
});

describe('LinkItemPipe and MoveItemPipe', () => {
  it('accepts a positive integer itemId and a position of 0 or more', () => {
    expect(new LinkItemPipe().transform({ itemId: 4 })).toEqual({ itemId: 4 });
    expect(new MoveItemPipe().transform({ position: 0 })).toEqual({
      position: 0,
    });
  });

  it.each([
    { itemId: 0 },
    { itemId: 1.5 },
    { itemId: '4' },
    {},
    { itemId: 1, quantity: 2 },
  ])('rejects the link body %p (a binder never carries a quantity)', (body) => {
    expect(() => new LinkItemPipe().transform(body)).toThrow(
      BadRequestException,
    );
  });

  it.each([{ position: -1 }, { position: 1.2 }, {}])(
    'rejects the move body %p',
    (body) => {
      expect(() => new MoveItemPipe().transform(body)).toThrow(
        BadRequestException,
      );
    },
  );
});

describe('BinderFiltersPipe', () => {
  it('accepts an optional name and rejects anything else', () => {
    const pipe = new BinderFiltersPipe();
    expect(pipe.transform({})).toEqual({});
    expect(pipe.transform({ name: ' ev ' })).toEqual({ name: 'ev' });
    expect(() => pipe.transform({ colour: 'red' })).toThrow(
      BadRequestException,
    );
    expect(() => pipe.transform({ name: ' ' })).toThrow(BadRequestException);
    expect(() => pipe.transform({ name: ['a', 'b'] })).toThrow(
      BadRequestException,
    );
    expect(() => pipe.transform({ name: 'x'.repeat(101) })).toThrow(
      BadRequestException,
    );
  });
});

describe('expectedRevision on binder writes (P2A26E1-187)', () => {
  it('stays optional on update and link, and is refused on create', () => {
    expect(new UpdateBinderPipe().transform({ name: 'A' })).toEqual({
      name: 'A',
    });
    expect(
      new UpdateBinderPipe().transform({ name: 'A', expectedRevision: 3 }),
    ).toEqual({ name: 'A', expectedRevision: 3 });
    expect(
      new LinkItemPipe().transform({ itemId: 4, expectedRevision: 0 }),
    ).toEqual({ itemId: 4, expectedRevision: 0 });
    expect(() =>
      new CreateBinderPipe().transform({ name: 'A', expectedRevision: 0 }),
    ).toThrow(BadRequestException);
  });

  it('does not count expectedRevision as a field to update', () => {
    expect(() =>
      new UpdateBinderPipe().transform({ expectedRevision: 1 }),
    ).toThrow(BadRequestException);
  });

  it.each([-1, 1.5, '2', null, 2_147_483_648])(
    'rejects the expectedRevision %p',
    (expectedRevision) => {
      expect(() =>
        new UpdateBinderPipe().transform({ name: 'A', expectedRevision }),
      ).toThrow(BadRequestException);
      expect(() =>
        new LinkItemPipe().transform({ itemId: 4, expectedRevision }),
      ).toThrow(BadRequestException);
    },
  );

  it('reads ?expectedRevision= on DELETE and rejects any other parameter', () => {
    const pipe = new ExpectedRevisionQueryPipe();
    expect(pipe.transform({})).toEqual({});
    expect(pipe.transform({ expectedRevision: '4' })).toEqual({
      expectedRevision: 4,
    });
    for (const query of [
      { expectedRevision: 'abc' },
      { expectedRevision: '-1' },
      { expectedRevision: ['1', '2'] },
      { expectedRevision: '2147483648' },
      { other: '1' },
    ]) {
      expect(() => pipe.transform(query)).toThrow(BadRequestException);
    }
  });
});
