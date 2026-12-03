import { Prisma } from '../generated/prisma/client';
import { toValuation, type PossessionRow } from './valuation-view';

const NOW = new Date('2026-11-18T15:00:00.000Z');
const PRICE_DATE = new Date('2026-11-18T10:20:36.190Z');

const price = (
  finish: string,
  amount: string,
  extra: Partial<PossessionRow['card']['prices'][number]> = {},
) => ({
  finish,
  amount: new Prisma.Decimal(amount),
  currency: 'USD',
  source: 'TCGplayer',
  referencedAt: PRICE_DATE,
  referencedAtIsReadDate: false,
  ...extra,
});

const row = (
  id: number,
  overrides: Partial<PossessionRow> & {
    prices?: PossessionRow['card']['prices'];
    name?: string;
    number?: string | null;
    setName?: string | null;
  } = {},
): PossessionRow => ({
  id,
  cardId: overrides.cardId ?? `card-${id}`,
  finish: overrides.finish ?? 'normal',
  quantity: overrides.quantity ?? 1,
  card: {
    name: overrides.name ?? `Carte ${id}`,
    collectionNumber: overrides.number === undefined ? '1' : overrides.number,
    set:
      overrides.setName === null
        ? null
        : { name: overrides.setName ?? 'Darkness Ablaze' },
    prices: overrides.prices ?? [],
  },
});

describe('toValuation', () => {
  it('returns an empty snapshot with no total for an empty collection', () => {
    expect(toValuation([], NOW)).toEqual({
      currency: 'USD',
      estimatedAt: '2026-11-18T15:00:00.000Z',
      total: null,
      items: [],
    });
  });

  it('prices each possession with its own finish and multiplies by the quantity', () => {
    const result = toValuation(
      [
        row(7, {
          cardId: 'swsh3-136',
          finish: 'holo',
          quantity: 2,
          name: 'Eevee',
          number: '136',
          prices: [price('normal', '0.24'), price('holo', '4.5')],
        }),
      ],
      NOW,
    );

    expect(result.total).toBe('9.00');
    expect(result.items).toEqual([
      {
        id: '7',
        cardId: 'swsh3-136',
        name: 'Eevee',
        setName: 'Darkness Ablaze',
        number: '136',
        finish: 'holo',
        quantity: 2,
        price: {
          amount: '4.50',
          source: 'TCGplayer',
          referencedAt: '2026-11-18T10:20:36.190Z',
          referencedAtIsReadDate: false,
        },
      },
    ]);
  });

  it('flags a price whose date is the date it was read, and counts it in the total', () => {
    const result = toValuation(
      [
        row(1, {
          prices: [price('normal', '2', { referencedAtIsReadDate: true })],
        }),
      ],
      NOW,
    );
    expect(result.total).toBe('2.00');
    expect(result.items[0].price?.referencedAtIsReadDate).toBe(true);
  });

  it('marks a possession without price as unknown, never zero, and leaves it out of the total', () => {
    const result = toValuation(
      [
        row(1, { quantity: 3, prices: [price('normal', '1.25')] }),
        row(2, { finish: 'reverse', prices: [price('normal', '9')] }),
      ],
      NOW,
    );

    expect(result.total).toBe('3.75');
    expect(result.items[1]).toEqual({
      id: '2',
      cardId: 'card-2',
      name: 'Carte 2',
      setName: 'Darkness Ablaze',
      number: '1',
      finish: 'reverse',
      quantity: 1,
      missingReason: 'unknown',
    });
    expect(result.items[1]).not.toHaveProperty('price');
  });

  it('gives a null total when no possession has a price', () => {
    const result = toValuation([row(1), row(2)], NOW);
    expect(result.total).toBeNull();
    expect(result.items.every((item) => item.missingReason === 'unknown')).toBe(
      true,
    );
  });

  it('keeps a known price of zero as a valid price with a total of 0.00', () => {
    const result = toValuation(
      [row(1, { prices: [price('normal', '0')] })],
      NOW,
    );
    expect(result.total).toBe('0.00');
    expect(result.items[0].price?.amount).toBe('0.00');
  });

  it('adds exactly, without floating point drift', () => {
    const result = toValuation(
      [
        row(1, { quantity: 3, prices: [price('normal', '0.10')] }),
        row(2, { prices: [price('normal', '0.20')] }),
      ],
      NOW,
    );
    expect(result.total).toBe('0.50');
  });

  it('omits the set and the number when the card has none', () => {
    const [item] = toValuation(
      [row(1, { setName: null, number: null })],
      NOW,
    ).items;
    expect(item).not.toHaveProperty('setName');
    expect(item).not.toHaveProperty('number');
  });

  it('treats a price in another currency as unknown (one currency per snapshot)', () => {
    const result = toValuation(
      [row(1, { prices: [price('normal', '2', { currency: 'EUR' })] })],
      NOW,
    );
    expect(result.items[0].missingReason).toBe('unknown');
    expect(result.total).toBeNull();
  });

  it('treats a price dated after the estimation as unknown', () => {
    const future = new Date('2026-11-18T15:00:00.001Z');
    const result = toValuation(
      [row(1, { prices: [price('normal', '2', { referencedAt: future })] })],
      NOW,
    );
    expect(result.items[0].missingReason).toBe('unknown');
  });

  it('accepts a price dated exactly at the estimation instant', () => {
    const result = toValuation(
      [row(1, { prices: [price('normal', '2', { referencedAt: NOW })] })],
      NOW,
    );
    expect(result.items[0].price?.referencedAt).toBe(
      '2026-11-18T15:00:00.000Z',
    );
  });
});
