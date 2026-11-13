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
    expect(pipe.transform(filters)).toEqual(filters);
    expect(pipe.transform({})).toEqual({});
  });

  it('rejects unknown parameters', () => {
    expect(() => pipe.transform({ page: '1' })).toThrow(
      new BadRequestException('Unknown query parameter: page'),
    );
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
