import { BadRequestException } from '@nestjs/common';
import { CardFiltersPipe } from './card-filters.pipe';

describe('CardFiltersPipe', () => {
  const pipe = new CardFiltersPipe();

  it('accepts supported string filters, including empty values', () => {
    const filters = {
      name: '',
      setId: 'set-1',
      rarity: 'rare',
      supertype: 'pokemon',
      type: 'fire',
    };
    expect(pipe.transform(filters)).toEqual({
      ...filters,
      page: 1,
      pageSize: 20,
    });
    expect(pipe.transform({})).toEqual({ page: 1, pageSize: 20 });
  });

  it('rejects unknown parameters', () => {
    expect(() => pipe.transform({ unknown: '1' })).toThrow(
      new BadRequestException('Unknown query parameter: unknown'),
    );
  });

  it('accepts each pagination parameter independently', () => {
    expect(pipe.transform({ page: '3' })).toEqual({ page: 3, pageSize: 20 });
    expect(pipe.transform({ pageSize: '5' })).toEqual({ page: 1, pageSize: 5 });
  });

  it.each([
    { page: '0' },
    { page: '-1' },
    { page: '1.5' },
    { page: ['1', '2'] },
    { page: '9999999999999999' },
    { page: '2147483648', pageSize: '2' },
    { pageSize: '0' },
    { pageSize: '101' },
    { pageSize: '' },
  ])('rejects invalid pagination %j', (query) => {
    expect(() => pipe.transform(query)).toThrow(BadRequestException);
  });

  it.each([[['one', 'two']], [{ nested: 'value' }], [null], [1]])(
    'rejects non-string filter values',
    (value) => {
      expect(() => pipe.transform({ name: value })).toThrow(
        new BadRequestException('Query parameter name must be a string'),
      );
    },
  );
});
