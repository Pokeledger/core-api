import { leadingNumber, sortItems, type SortableItem } from './item-sort';
import type { FinishName } from './finish';

let nextId = 1;
const item = (
  cardId: string,
  name: string,
  finish: FinishName,
  quantity: number,
  extra: Partial<SortableItem['card']> = {},
): SortableItem => ({
  id: nextId++,
  finish,
  quantity,
  card: {
    id: cardId,
    name,
    collectionNumber: '1',
    rarity: 'Common',
    set: { name: 'Base' },
    ...extra,
  },
});

const keys = (items: SortableItem[]) =>
  items.map((entry) => `${entry.card.id}:${entry.finish}`);

describe('sortItems', () => {
  beforeEach(() => {
    nextId = 1;
  });

  it('sorts by name without case, then card id, then finish normal/holo/reverse', () => {
    const items = [
      item('b-1', 'eevee', 'reverse', 1),
      item('c-1', 'Alakazam', 'holo', 1),
      item('b-1', 'eevee', 'normal', 1),
      item('a-1', 'Eevee', 'holo', 1),
    ];
    expect(keys(sortItems(items, 'name'))).toEqual([
      'c-1:holo',
      'a-1:holo',
      'b-1:normal',
      'b-1:reverse',
    ]);
  });

  it('sorts by set name, personal cards last, then by the leading digits of the number', () => {
    const items = [
      item('p-1', 'Mine', 'normal', 1, { set: null, collectionNumber: '7' }),
      item('x-133', 'X', 'normal', 1, {
        set: { name: 'base' },
        collectionNumber: '133/165',
      }),
      item('x-25', 'Y', 'normal', 1, {
        set: { name: 'Base' },
        collectionNumber: '25',
      }),
      item('x-tg', 'Z', 'normal', 1, {
        set: { name: 'Base' },
        collectionNumber: 'TG01',
      }),
      item('a-1', 'A', 'normal', 1, {
        set: { name: 'Alpha' },
        collectionNumber: '9',
      }),
    ];
    expect(keys(sortItems(items, 'set'))).toEqual([
      'a-1:normal',
      'x-25:normal',
      'x-133:normal',
      'x-tg:normal',
      'p-1:normal',
    ]);
  });

  it('sorts by rarity, the rarest first, unknown last', () => {
    const items = [
      item('c', 'C', 'normal', 1, { rarity: 'Common' }),
      item('u', 'U', 'normal', 1, { rarity: null }),
      item('s', 'S', 'normal', 1, { rarity: 'Rare Secret' }),
      item('r', 'R', 'normal', 1, { rarity: 'Rare Holo' }),
    ];
    expect(keys(sortItems(items, 'rarity'))).toEqual([
      's:normal',
      'r:normal',
      'c:normal',
      'u:normal',
    ]);
  });

  it('sorts by the total of the card, all finishes added, and keeps its finishes together', () => {
    const items = [
      item('few', 'Few', 'normal', 2),
      item('many', 'Many', 'normal', 3),
      item('many', 'Many', 'holo', 4),
      item('mid', 'Mid', 'holo', 5),
    ];
    expect(keys(sortItems(items, 'quantity'))).toEqual([
      'many:normal',
      'many:holo',
      'mid:holo',
      'few:normal',
    ]);
    expect(keys(sortItems(items, 'quantity_asc'))).toEqual([
      'few:normal',
      'mid:holo',
      'many:normal',
      'many:holo',
    ]);
  });

  it('is stable: the same input gives the same order and the input is untouched', () => {
    const items = [
      item('a', 'Same', 'normal', 1),
      item('b', 'Same', 'normal', 1),
    ];
    const snapshot = [...items];
    const once = keys(sortItems(items, 'quantity'));
    expect(keys(sortItems([...items].reverse(), 'quantity'))).toEqual(once);
    expect(items).toEqual(snapshot);
  });
});

describe('leadingNumber', () => {
  it.each([
    ['25', 25],
    ['133/165', 133],
    ['007', 7],
  ])('reads %s as %d', (value, expected) => {
    expect(leadingNumber(value)).toBe(expected);
  });

  it.each([['TG01'], [null], ['']])('puts %j last', (value) => {
    expect(leadingNumber(value)).toBe(Number.POSITIVE_INFINITY);
  });
});
