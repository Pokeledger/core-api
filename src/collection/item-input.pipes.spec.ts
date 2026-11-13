import { BadRequestException } from '@nestjs/common';
import {
  CreateLocalCardPipe,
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

  it('applies the defaults: first page of 20, sorted by name', () => {
    expect(pipe.transform({})).toEqual({
      sort: 'name',
      page: 1,
      pageSize: 20,
    });
  });

  it.each(['name', 'set', 'rarity', 'quantity', 'quantity_asc'])(
    'accepts the Android sort %s',
    (sort) => {
      expect(pipe.transform({ sort })).toMatchObject({ sort });
    },
  );

  it('parses every supported filter together', () => {
    expect(
      pipe.transform({
        name: ' eevee ',
        setId: 'swsh3',
        supertype: 'Pokémon',
        rarity: 'Rare',
        cardId: 'swsh3-136',
        finish: 'holo',
        number: '136',
        nationalPokedexNumber: '133',
        secret: 'false',
        quantity: '3',
        minQuantity: '2',
        doublesOnly: 'true',
        sort: 'quantity',
        page: '3',
        pageSize: '50',
      }),
    ).toEqual({
      name: 'eevee',
      setId: 'swsh3',
      supertype: 'Pokémon',
      rarity: 'Rare',
      cardId: 'swsh3-136',
      finish: 'holo',
      number: '136',
      nationalPokedexNumber: 133,
      secret: false,
      quantity: 3,
      minQuantity: 2,
      doublesOnly: true,
      sort: 'quantity',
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
    ['the removed order parameter', { order: 'desc' }],
    ['the removed pokedex parameter', { pokedex: '25' }],
    ['a quantity of 0', { quantity: '0' }],
    ['a quantity above the 32 bit limit', { quantity: '2147483648' }],
    ['an empty cardId', { cardId: ' ' }],
    ['a name above 100 characters', { name: 'a'.repeat(101) }],
    ['a non boolean doublesOnly', { doublesOnly: 'maybe' }],
    ['a repeated parameter', { name: ['a', 'b'] }],
    ['a Pokedex number of 0', { nationalPokedexNumber: '0' }],
    ['a non boolean secret', { secret: 'maybe' }],
    ['an empty number', { number: ' ' }],
  ])('rejects %s', (_label, query) => {
    expect(() => pipe.transform(query)).toThrow(BadRequestException);
  });
});

describe('CreateLocalCardPipe', () => {
  const pipe = new CreateLocalCardPipe();
  const valid = {
    name: ' Ma carte maison ',
    number: '7',
    setId: 'swsh3',
    finish: 'normal',
    quantity: 2,
  };

  it('accepts a valid body, trims the text and defaults scanned to false', () => {
    expect(pipe.transform(valid)).toEqual({
      name: 'Ma carte maison',
      number: '7',
      setId: 'swsh3',
      finish: 'normal',
      quantity: 2,
      scanned: false,
    });
  });

  it.each([
    ['a missing name', { ...valid, name: undefined }],
    ['an empty name', { ...valid, name: ' ' }],
    ['a name above 200 characters', { ...valid, name: 'x'.repeat(201) }],
    ['a missing number', { ...valid, number: undefined }],
    ['a missing setId', { ...valid, setId: undefined }],
    ['the dot setId', { ...valid, setId: '.' }],
    ['an unknown finish', { ...valid, finish: 'promo' }],
    ['a zero quantity', { ...valid, quantity: 0 }],
    ['an unknown field', { ...valid, ownerId: 'x' }],
  ])('rejects %s', (_label, body) => {
    expect(() => pipe.transform(body)).toThrow(BadRequestException);
  });
});
