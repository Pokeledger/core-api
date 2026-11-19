import { BadRequestException } from '@nestjs/common';
import { SetFiltersPipe } from './set-filters.pipe';

describe('SetFiltersPipe', () => {
  const pipe = new SetFiltersPipe();

  it('sorts by most recent release date when no sort is given', () => {
    expect(pipe.transform({})).toEqual({ sort: 'release_date_desc' });
  });

  it('accepts both sorts and trims the name', () => {
    expect(pipe.transform({ sort: 'name_asc', name: ' base ' })).toEqual({
      sort: 'name_asc',
      name: 'base',
    });
    expect(pipe.transform({ sort: 'release_date_desc' })).toEqual({
      sort: 'release_date_desc',
    });
  });

  it.each([
    [{ unknown: '1' }],
    [{ page: '1' }],
    [{ sort: 'cards' }],
    [{ sort: ['name_asc', 'name_asc'] }],
    [{ sort: '' }],
    [{ name: '' }],
    [{ name: '   ' }],
    [{ name: ['a', 'b'] }],
    [{ name: 'x'.repeat(101) }],
  ])('rejects %j with 400', (query) => {
    expect(() => pipe.transform(query)).toThrow(BadRequestException);
  });
});
