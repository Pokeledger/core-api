import { BadRequestException } from '@nestjs/common';
import { CardFiltersPipe } from './card-filters.pipe';

describe('CardFiltersPipe', () => {
  const pipe = new CardFiltersPipe();

  it('applies the same defaults as the inventory: first page of 20', () => {
    expect(pipe.transform({})).toEqual({ page: 1, pageSize: 20 });
  });

  it('accepts every card criterion and the catalog-only type', () => {
    expect(
      pipe.transform({
        name: ' eev ',
        setId: 'set-1',
        rarity: 'rare',
        supertype: 'pokemon',
        number: '136',
        nationalPokedexNumber: '133',
        secret: 'true',
        type: 'fire',
        page: '2',
        pageSize: '50',
      }),
    ).toEqual({
      name: 'eev',
      setId: 'set-1',
      rarity: 'rare',
      supertype: 'pokemon',
      number: '136',
      nationalPokedexNumber: 133,
      secret: true,
      type: 'fire',
      page: 2,
      pageSize: 50,
    });
  });

  it('rejects unknown parameters', () => {
    expect(() => pipe.transform({ unknown: '1' })).toThrow(
      new BadRequestException('Unknown query parameter: unknown'),
    );
  });

  it('rejects the possession filters, which belong to the inventory', () => {
    expect(() => pipe.transform({ doublesOnly: 'true' })).toThrow(
      new BadRequestException('Unknown query parameter: doublesOnly'),
    );
    expect(() => pipe.transform({ owned: 'true' })).toThrow(
      BadRequestException,
    );
  });

  it('accepts the finish and the sort of the app', () => {
    expect(pipe.transform({ finish: 'reverse', sort: 'name_asc' })).toEqual({
      page: 1,
      pageSize: 20,
      finish: 'reverse',
      sort: 'name_asc',
    });
    expect(pipe.transform({ sort: 'relevance' })).toMatchObject({
      sort: 'relevance',
    });
  });

  it.each([
    { finish: 'promo' },
    { finish: 'Holo' },
    { finish: '' },
    { finish: ['holo', 'normal'] },
    { sort: 'id_desc' },
    { sort: 'NAME_ASC' },
    { sort: ['name_asc', 'relevance'] },
  ])('rejects the invalid value %j', (query) => {
    expect(() => pipe.transform(query)).toThrow(BadRequestException);
  });

  it.each([{ collectorNumber: '1/2' }, { pokedexNumber: '133' }])(
    'does not combine finish or sort with the scan parameters %j',
    (scan) => {
      for (const extra of [{ finish: 'holo' }, { sort: 'name_asc' }]) {
        expect(() => pipe.transform({ ...scan, ...extra })).toThrow(
          BadRequestException,
        );
      }
    },
  );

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
        new BadRequestException('Query parameter name must be a single string'),
      );
    },
  );

  it.each(['name', 'setId', 'rarity', 'supertype', 'number', 'type'])(
    'rejects an empty %s like the inventory does',
    (filter) => {
      expect(() => pipe.transform({ [filter]: '  ' })).toThrow(
        new BadRequestException(
          `Query parameter ${filter} must be a non-empty string`,
        ),
      );
    },
  );

  it.each([
    { nationalPokedexNumber: '0' },
    { nationalPokedexNumber: 'abc' },
    { secret: 'maybe' },
  ])('rejects the invalid criterion %j', (query) => {
    expect(() => pipe.transform(query)).toThrow(BadRequestException);
  });
});
