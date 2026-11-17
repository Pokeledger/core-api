import type { PrismaService } from '../prisma/prisma.service';
import { StatisticsService } from './statistics.service';

const USER = '11111111-1111-4111-8111-111111111111';

function setup(rarityRows: unknown[] = [], setRows: unknown[] = []) {
  const prisma = {
    $queryRaw: jest
      .fn()
      .mockResolvedValueOnce(rarityRows)
      .mockResolvedValueOnce(setRows),
  };
  return {
    prisma,
    service: new StatisticsService(prisma as unknown as PrismaService),
  };
}

// Valeurs liees d'une requete SQL ecrite avec une `Prisma.sql` (le 1er element est le texte).
const paramsOf = (prisma: ReturnType<typeof setup>['prisma'], call: number) =>
  (prisma.$queryRaw.mock.calls[call] as [unknown, ...unknown[]]).slice(1);

describe('StatisticsService', () => {
  it('answers zeros for an empty collection', async () => {
    const { service } = setup();

    expect(await service.get(USER, {})).toEqual({
      copies: 0,
      distinctCards: 0,
      references: 0,
      duplicates: 0,
      byRarity: [],
      sets: [],
    });
  });

  it('reads the collection of the user of the session only, as a bound parameter', async () => {
    const { prisma, service } = setup();

    await service.get(USER, {});

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    expect(paramsOf(prisma, 0)).toContain(USER);
    expect(paramsOf(prisma, 1)).toContain(USER);
  });

  it('turns the rows of the database into the contract', async () => {
    const { service } = setup(
      [
        {
          rarity: 'Rare',
          copies: 4n,
          distinct_cards: 1n,
          references: 2n,
          duplicates: 2n,
        },
      ],
      [
        {
          set_id: 'swsh3',
          set_name: 'Darkness Ablaze',
          base_done: 1n,
          base_total: 1n,
          secret_done: 1n,
          secret_total: 1n,
        },
      ],
    );

    expect(await service.get(USER, {})).toEqual({
      copies: 4,
      distinctCards: 1,
      references: 2,
      duplicates: 2,
      byRarity: [{ rarity: 'Rare', copies: 4, distinctCards: 1 }],
      sets: [
        {
          setId: 'swsh3',
          setName: 'Darkness Ablaze',
          base: { completed: 1, total: 1, acquired: 1, target: 1, missing: 0 },
          secret: {
            completed: 1,
            total: 1,
            acquired: 1,
            target: 1,
            missing: 0,
          },
        },
      ],
    });
  });

  it('binds the filters, and sends null when a filter is absent', async () => {
    const { prisma, service } = setup();

    await service.get(USER, { setId: 'sv1', rarity: 'Rare', finish: 'holo' });

    expect(paramsOf(prisma, 0)).toEqual(
      expect.arrayContaining(['holo', 'Rare', 'sv1']),
    );
    const none = setup();
    await none.service.get(USER, {});
    expect(paramsOf(none.prisma, 0)).toEqual(
      expect.arrayContaining([null, false]),
    );
  });

  it('gives no completion for the personal cards: they are in no official set (RM-STA-03)', async () => {
    const { prisma, service } = setup([
      {
        rarity: null,
        copies: 1n,
        distinct_cards: 1n,
        references: 1n,
        duplicates: 0n,
      },
    ]);

    const stats = await service.get(USER, { setId: 'personal' });

    expect(stats.sets).toEqual([]);
    expect(stats.copies).toBe(1);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });
});
