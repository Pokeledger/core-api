import { orderCards, type SortableCard } from './card-order';

const card = (
  id: string,
  setId: string | null,
  collectionNumber: string | null,
  name = id,
): SortableCard => ({ id, name, setId, collectionNumber });
const ids = (cards: SortableCard[]) => cards.map((c) => c.id);

describe('orderCards', () => {
  it('orders by set, then by the numeric collection number (2 before 10)', () => {
    const cards = [
      card('sv3pt5-10', 'sv3pt5', '10'),
      card('sv3pt5-2', 'sv3pt5', '2'),
      card('base1-100', 'base1', '100'),
      card('sv3pt5-1', 'sv3pt5', '1'),
    ];
    expect(ids(orderCards(cards, undefined))).toEqual([
      'base1-100',
      'sv3pt5-1',
      'sv3pt5-2',
      'sv3pt5-10',
    ]);
  });

  it('puts the numbers with letters after the plain ones, in text order', () => {
    const cards = [
      card('s-TG10', 's', 'TG10'),
      card('s-3a', 's', '3a'),
      card('s-3', 's', '3'),
      card('s-TG02', 's', 'TG02'),
      card('s-none', 's', null),
      card('s-20', 's', '20'),
    ];
    expect(ids(orderCards(cards, undefined))).toEqual([
      's-3',
      's-3a',
      's-20',
      's-TG02',
      's-TG10',
      's-none',
    ]);
  });

  it('puts the personal cards (no set) after the cards of a set, and breaks ties by ID', () => {
    const cards = [
      card('z', null, '1'),
      card('b', 'a', '1'),
      card('a', 'a', '1'),
    ];
    expect(ids(orderCards(cards, undefined))).toEqual(['a', 'b', 'z']);
  });

  it('orders by name without case, then ID, with name_asc', () => {
    const cards = [
      card('3', 's', '1', 'pikachu'),
      card('2', 's', '2', 'Eevee'),
      card('1', 's', '9', 'eevee'),
    ];
    expect(ids(orderCards(cards, 'name_asc'))).toEqual(['1', '2', '3']);
  });

  it('places accented names with their base letter, not after z', () => {
    const cards = [
      card('4', 's', '1', 'Zubat'),
      card('3', 's', '2', 'Électhor'),
      card('2', 's', '3', 'Flabébé'),
      card('1', 's', '4', 'Flabebe'),
      card('5', 's', '5', 'Abra'),
    ];
    expect(orderCards(cards, 'name_asc').map((c) => c.name)).toEqual([
      'Abra',
      'Électhor',
      'Flabebe',
      'Flabébé',
      'Zubat',
    ]);
  });

  it('keeps the natural order for sort=relevance and does not change the input', () => {
    const cards = [card('b', 's', '10'), card('a', 's', '2')];
    expect(ids(orderCards(cards, 'relevance'))).toEqual(['a', 'b']);
    expect(ids(cards)).toEqual(['b', 'a']);
  });
});
