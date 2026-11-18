import { BadRequestException } from '@nestjs/common';
import {
  MAX_POKEMON_NAME_LENGTH,
  PokemonQueryPipe,
} from './pokemon-query.pipe';

describe('PokemonQueryPipe', () => {
  const pipe = new PokemonQueryPipe();

  it('reads no criterion when nothing is sent', () => {
    expect(pipe.transform({})).toEqual({});
  });

  it('reads the name trimmed and the exact national number', () => {
    expect(
      pipe.transform({ name: '  eevee ', nationalPokedexNumber: '133' }),
    ).toEqual({ name: 'eevee', nationalPokedexNumber: 133 });
  });

  it('accepts the bounds of the number', () => {
    expect(pipe.transform({ nationalPokedexNumber: '1' })).toEqual({
      nationalPokedexNumber: 1,
    });
    expect(pipe.transform({ nationalPokedexNumber: '2147483647' })).toEqual({
      nationalPokedexNumber: 2147483647,
    });
  });

  it.each([
    [{ name: '' }, 'empty name'],
    [{ name: '   ' }, 'blank name'],
    [{ name: ['a', 'b'] }, 'repeated name'],
    [{ name: 'x'.repeat(MAX_POKEMON_NAME_LENGTH + 1) }, 'too long name'],
    [{ nationalPokedexNumber: '' }, 'empty number'],
    [{ nationalPokedexNumber: '0' }, 'number 0'],
    [{ nationalPokedexNumber: '-1' }, 'negative number'],
    [{ nationalPokedexNumber: '1.5' }, 'decimal number'],
    [{ nationalPokedexNumber: 'abc' }, 'number that is not a number'],
    [{ nationalPokedexNumber: '2147483648' }, 'number above int32'],
    [{ nationalPokedexNumber: ['1', '2'] }, 'repeated number'],
    [{ page: '1' }, 'unknown parameter'],
    [{ pokedexNumber: '133' }, 'old parameter name'],
  ])('refuses %j (%s) with a 400', (query) => {
    expect(() => pipe.transform(query)).toThrow(BadRequestException);
  });
});
