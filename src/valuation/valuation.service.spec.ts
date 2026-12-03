import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ValuationService } from './valuation.service';

describe('ValuationService', () => {
  const NOW = new Date('2026-11-18T15:00:00.000Z');
  const findMany = jest.fn();
  const service = new ValuationService({
    item: { findMany },
  } as unknown as PrismaService);

  beforeEach(() => findMany.mockReset());

  it('reads only the possessions of the session user, with their card, set and prices', async () => {
    findMany.mockResolvedValue([]);

    await service.estimate('11111111-1111-4111-8111-111111111111', NOW);

    expect(findMany).toHaveBeenCalledTimes(1);
    const args = findMany.mock.calls[0][0] as {
      where: unknown;
      select: { card: { select: { prices: unknown; set: unknown } } };
    };
    expect(args.where).toEqual({
      userId: '11111111-1111-4111-8111-111111111111',
      quantity: { gt: 0 },
    });
    expect(args.select.card.select.prices).toBeDefined();
    expect(args.select.card.select.set).toEqual({ select: { name: true } });
  });

  it('returns the snapshot dated at the estimation instant', async () => {
    findMany.mockResolvedValue([
      {
        id: 4,
        cardId: 'swsh3-136',
        finish: 'normal',
        quantity: 2,
        card: {
          name: 'Eevee',
          collectionNumber: '136',
          set: { name: 'Darkness Ablaze' },
          prices: [
            {
              finish: 'normal',
              amount: new Prisma.Decimal('0.24'),
              currency: 'USD',
              source: 'TCGplayer',
              referencedAt: new Date('2026-11-08T10:20:36.190Z'),
              referencedAtIsReadDate: false,
            },
          ],
        },
      },
    ]);

    const result = await service.estimate('u', NOW);

    expect(result.estimatedAt).toBe('2026-11-18T15:00:00.000Z');
    expect(result.total).toBe('0.48');
    expect(result.items).toHaveLength(1);
  });

  it('propagates a database failure instead of returning an empty collection', async () => {
    findMany.mockRejectedValue(new Error('database down'));
    await expect(service.estimate('u', NOW)).rejects.toThrow('database down');
  });
});
