import { BadRequestException } from '@nestjs/common';
import { SetsFiltersPipe, SummaryFiltersPipe } from './shelf-filters.pipe';

const sets = (query: Record<string, unknown>) =>
  new SetsFiltersPipe().transform(query);
const summary = (query: Record<string, unknown>) =>
  new SummaryFiltersPipe().transform(query);

function refused(run: () => unknown) {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

// Les noms viennent de `InventoryApi.listSets` et `InventoryApi.summary` du frontend
// (docs/api/inventory.md) : mêmes filtres que `GET /collection/items`.
describe('GET /collection/sets filters', () => {
  it('defaults to page 1, 20 per page and the name order', () => {
    expect(sets({})).toEqual({ page: 1, pageSize: 20, sort: 'name' });
  });

  it('reads every filter the Android app sends', () => {
    expect(
      sets({
        page: '2',
        pageSize: '10',
        name: 'eevee',
        rarity: 'Rare',
        finish: 'holo',
        nationalPokedexNumber: '133',
        quantity: '3',
        minQuantity: '2',
        sort: 'cards',
      }),
    ).toEqual({
      page: 2,
      pageSize: 10,
      name: 'eevee',
      rarity: 'Rare',
      finish: 'holo',
      nationalPokedexNumber: 133,
      quantity: 3,
      minQuantity: 2,
      sort: 'cards',
    });
  });

  it.each(['name', 'cards', 'cards_asc'])('accepts sort=%s', (sort) => {
    expect(sets({ sort }).sort).toBe(sort);
  });

  it.each([
    ['an unknown sort', { sort: 'rarity' }],
    ['the item sort quantity', { sort: 'quantity' }],
    ['page 0', { page: '0' }],
    ['a page size above 100', { pageSize: '101' }],
    ['an unknown finish', { finish: 'promo' }],
    ['a quantity below 1', { quantity: '0' }],
    ['a minQuantity below 1', { minQuantity: '0' }],
    ['a name above 100 characters', { name: 'x'.repeat(101) }],
    ['a Pokédex number below 1', { nationalPokedexNumber: '0' }],
    ['a repeated parameter', { name: ['a', 'b'] }],
    ['setId (it does not apply to the shelves)', { setId: 'swsh3' }],
    ['cardId', { cardId: 'swsh3-136' }],
    ['an unknown parameter', { foo: '1' }],
  ])('answers 400 for %s', (_label, query) => {
    expect(refused(() => sets(query))).toBeInstanceOf(BadRequestException);
  });
});

describe('GET /collection/summary filters', () => {
  it('has no default: no filter means the whole collection', () => {
    expect(summary({})).toEqual({});
  });

  it('reads every filter the Android app sends', () => {
    expect(
      summary({
        name: 'eevee',
        setId: 'swsh3',
        rarity: 'Rare',
        finish: 'reverse',
        nationalPokedexNumber: '133',
        quantity: '3',
        minQuantity: '2',
      }),
    ).toEqual({
      name: 'eevee',
      setId: 'swsh3',
      rarity: 'Rare',
      finish: 'reverse',
      nationalPokedexNumber: 133,
      quantity: 3,
      minQuantity: 2,
    });
  });

  it.each([
    ['page', { page: '1' }],
    ['pageSize', { pageSize: '10' }],
    ['sort', { sort: 'name' }],
    ['cardId', { cardId: 'swsh3-136' }],
    ['an unknown parameter', { foo: '1' }],
    ['an unknown finish', { finish: 'promo' }],
    ['minQuantity 0', { minQuantity: '0' }],
  ])('answers 400 for %s', (_label, query) => {
    expect(refused(() => summary(query))).toBeInstanceOf(BadRequestException);
  });
});
