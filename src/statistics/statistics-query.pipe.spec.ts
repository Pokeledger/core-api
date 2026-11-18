import { BadRequestException } from '@nestjs/common';
import {
  MAX_FILTER_LENGTH,
  PERSONAL_SET,
  StatisticsQueryPipe,
} from './statistics-query.pipe';

describe('StatisticsQueryPipe', () => {
  const pipe = new StatisticsQueryPipe();

  it('reads no filter when nothing is sent', () => {
    expect(pipe.transform({})).toEqual({});
  });

  it('reads the three filters, trimmed', () => {
    expect(
      pipe.transform({ setId: ' sv1 ', rarity: ' Rare Holo ', finish: 'holo' }),
    ).toEqual({ setId: 'sv1', rarity: 'Rare Holo', finish: 'holo' });
  });

  it('accepts the personal set and every finish', () => {
    expect(pipe.transform({ setId: PERSONAL_SET })).toEqual({
      setId: 'personal',
    });
    for (const finish of ['normal', 'holo', 'reverse']) {
      expect(pipe.transform({ finish })).toEqual({ finish });
    }
  });

  it.each([
    [{ setId: '' }, 'empty setId'],
    [{ rarity: '   ' }, 'blank rarity'],
    [{ finish: '' }, 'empty finish'],
    [{ finish: 'promo' }, 'unknown finish'],
    [{ finish: 'HOLO' }, 'finish with another case'],
    [{ setId: ['a', 'b'] }, 'repeated setId'],
    [{ rarity: ['Rare', 'Common'] }, 'repeated rarity'],
    [{ finish: ['holo', 'normal'] }, 'repeated finish'],
    [{ setId: 'x'.repeat(MAX_FILTER_LENGTH + 1) }, 'too long setId'],
    [{ page: '1' }, 'unknown parameter'],
    [{ userId: 'someone-else' }, 'user id in the query'],
  ])('refuses %j (%s) with a 400', (query) => {
    expect(() => pipe.transform(query)).toThrow(BadRequestException);
  });
});
