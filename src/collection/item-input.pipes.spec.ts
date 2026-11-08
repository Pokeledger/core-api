import { BadRequestException } from '@nestjs/common';
import {
  CreateItemPipe,
  ItemFiltersPipe,
  UpdateItemPipe,
} from './item-input.pipes';

describe('CreateItemPipe', () => {
  const pipe = new CreateItemPipe();

  it('accepts a valid body and defaults scanned to false', () => {
    expect(
      pipe.transform({ cardId: ' swsh3-136 ', finish: 'holo', quantity: 2 }),
    ).toEqual({
      cardId: 'swsh3-136',
      finish: 'holo',
      quantity: 2,
      scanned: false,
    });
  });

  it.each([
    ['a missing cardId', { finish: 'holo', quantity: 1 }],
    ['an empty cardId', { cardId: ' ', finish: 'holo', quantity: 1 }],
    ['a missing finish', { cardId: 'a', quantity: 1 }],
    ['the removed finish promo', { cardId: 'a', finish: 'promo', quantity: 1 }],
    [
      'the old finish holographique',
      { cardId: 'a', finish: 'holographique', quantity: 1 },
    ],
    ['a zero quantity', { cardId: 'a', finish: 'normal', quantity: 0 }],
    ['a negative quantity', { cardId: 'a', finish: 'normal', quantity: -2 }],
    ['a decimal quantity', { cardId: 'a', finish: 'normal', quantity: 1.5 }],
    ['a string quantity', { cardId: 'a', finish: 'normal', quantity: '2' }],
    [
      'a non boolean scanned',
      { cardId: 'a', finish: 'normal', quantity: 1, scanned: 'yes' },
    ],
    [
      'an unknown field',
      { cardId: 'a', finish: 'normal', quantity: 1, userId: 'x' },
    ],
  ])('rejects %s', (_label, body) => {
    expect(() => pipe.transform(body)).toThrow(BadRequestException);
  });

  it('rejects a body that is not an object', () => {
    expect(() => pipe.transform(null)).toThrow(BadRequestException);
    expect(() => pipe.transform([])).toThrow(BadRequestException);
  });
});

describe('UpdateItemPipe', () => {
  const pipe = new UpdateItemPipe();

  it('accepts a quantity, a finish or both', () => {
    expect(pipe.transform({ quantity: 3 })).toEqual({ quantity: 3 });
    expect(pipe.transform({ finish: 'reverse' })).toEqual({
      finish: 'reverse',
    });
  });

  it.each([
    ['an empty body', {}],
    ['a zero quantity', { quantity: 0 }],
    ['an unknown finish', { finish: 'full-holo' }],
    ['an unknown field', { cardId: 'other' }],
  ])('rejects %s', (_label, body) => {
    expect(() => pipe.transform(body)).toThrow(BadRequestException);
  });
});

describe('ItemFiltersPipe', () => {
  const pipe = new ItemFiltersPipe();

  it('applies the defaults: first page of 20, sorted by set', () => {
    expect(pipe.transform({})).toEqual({
      sort: 'set',
      order: 'asc',
      page: 1,
      pageSize: 20,
    });
  });

  it('parses every supported filter together', () => {
    expect(
      pipe.transform({
        name: ' eevee ',
        setId: 'swsh3',
        supertype: 'Pokémon',
        rarity: 'Rare',
        finish: 'holo',
        minQuantity: '2',
        doublesOnly: 'true',
        sort: 'quantity',
        order: 'desc',
        page: '3',
        pageSize: '50',
      }),
    ).toEqual({
      name: 'eevee',
      setId: 'swsh3',
      supertype: 'Pokémon',
      rarity: 'Rare',
      finish: 'holo',
      minQuantity: 2,
      doublesOnly: true,
      sort: 'quantity',
      order: 'desc',
      page: 3,
      pageSize: 50,
    });
  });

  it.each([
    ['an unknown parameter', { colour: 'red' }],
    ['an unknown finish', { finish: 'promo' }],
    ['an empty name', { name: ' ' }],
    ['a page of 0', { page: '0' }],
    ['a decimal page', { page: '1.5' }],
    ['a page size above 100', { pageSize: '101' }],
    ['a page size of 0', { pageSize: '0' }],
    ['a negative minQuantity', { minQuantity: '-1' }],
    ['an unknown sort', { sort: 'price' }],
    ['an unknown order', { order: 'up' }],
    ['a non boolean doublesOnly', { doublesOnly: 'maybe' }],
    ['a repeated parameter', { name: ['a', 'b'] }],
  ])('rejects %s', (_label, query) => {
    expect(() => pipe.transform(query)).toThrow(BadRequestException);
  });
});
