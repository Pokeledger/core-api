import { encodeCursor } from './history-cursor';
import { HistoryService } from './history.service';

const USER_A = '11111111-1111-4111-8111-111111111111';

function event(over: Record<string, unknown> = {}) {
  return {
    id: 411,
    userId: USER_A,
    type: 'acquisition',
    occurredAt: new Date('2026-11-10T14:22:05.000Z'),
    cardId: 'sv3pt5-133',
    finish: 'holo',
    previousFinish: null,
    quantityDelta: 2,
    summary: null,
    card: {
      id: 'sv3pt5-133',
      name: 'Eevee',
      collectionNumber: '133',
      set: { name: '151' },
    },
    ...over,
  };
}

function setup(rows: unknown[] = []) {
  const prisma = {
    historyEvent: { findMany: jest.fn().mockResolvedValue(rows) },
  };
  return { prisma, service: new HistoryService(prisma as never) };
}

const defaults = { limit: 20, order: 'desc', type: undefined } as const;

describe('HistoryService.list', () => {
  it('answers an empty history with 200 data, not an error', async () => {
    const { service } = setup([]);

    await expect(service.list(USER_A, defaults)).resolves.toEqual({
      items: [],
      nextCursor: null,
    });
  });

  it('only reads the events of the session user', async () => {
    const { prisma, service } = setup([]);

    await service.list(USER_A, defaults);

    expect(prisma.historyEvent.findMany.mock.calls[0][0].where).toMatchObject({
      userId: USER_A,
    });
  });

  it('orders by date then id, newest first, and asks one more row than the limit', async () => {
    const { prisma, service } = setup([]);

    await service.list(USER_A, { ...defaults, limit: 5 });

    expect(prisma.historyEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        take: 6,
      }),
    );
  });

  it('reverses both directions with order=asc', async () => {
    const { prisma, service } = setup([]);

    await service.list(USER_A, { ...defaults, order: 'asc' });

    expect(prisma.historyEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      }),
    );
  });

  it('filters by type', async () => {
    const { prisma, service } = setup([]);

    await service.list(USER_A, { ...defaults, type: 'removal' });

    expect(prisma.historyEvent.findMany.mock.calls[0][0].where).toMatchObject({
      userId: USER_A,
      type: 'removal',
    });
  });

  it('answers a movement in the contract shape: ISO date, card, finish, delta', async () => {
    const { service } = setup([event()]);

    const page = await service.list(USER_A, defaults);

    expect(page.items).toEqual([
      {
        id: 411,
        type: 'acquisition',
        occurredAt: '2026-11-10T14:22:05.000Z',
        card: {
          id: 'sv3pt5-133',
          name: 'Eevee',
          setName: '151',
          number: '133',
        },
        finish: 'holo',
        quantityDelta: 2,
      },
    ]);
  });

  it('adds previousFinish only for a finish correction', async () => {
    const { service } = setup([
      event({
        id: 409,
        type: 'correction',
        finish: 'reverse',
        previousFinish: 'normal',
        quantityDelta: 1,
      }),
    ]);

    const page = await service.list(USER_A, defaults);

    expect(page.items[0]).toMatchObject({
      type: 'correction',
      finish: 'reverse',
      previousFinish: 'normal',
      quantityDelta: 1,
    });
  });

  it('answers an import with its summary and no card, finish or delta', async () => {
    const summary = {
      copiesAdded: 214,
      cardsCreated: 160,
      cardsUpdated: 40,
      unrecognized: 3,
    };
    const { service } = setup([
      event({
        id: 412,
        type: 'import',
        card: null,
        cardId: null,
        finish: null,
        quantityDelta: null,
        summary,
      }),
    ]);

    const page = await service.list(USER_A, defaults);

    expect(page.items[0]).toEqual({
      id: 412,
      type: 'import',
      occurredAt: '2026-11-10T14:22:05.000Z',
      summary,
    });
  });

  it('keeps a card without set or number with null-free optional fields', async () => {
    const { service } = setup([
      event({
        card: {
          id: 'local-1',
          name: 'Ma carte',
          collectionNumber: null,
          set: null,
        },
      }),
    ]);

    const page = await service.list(USER_A, defaults);

    expect(page.items[0].card).toEqual({ id: 'local-1', name: 'Ma carte' });
  });

  describe('pagination by cursor (RM-HIS-05)', () => {
    it('gives a nextCursor when there is one more row than the limit, and drops that row', async () => {
      const rows = [
        event({ id: 3, occurredAt: new Date('2026-11-10T00:00:03.000Z') }),
        event({ id: 2, occurredAt: new Date('2026-11-10T00:00:02.000Z') }),
        event({ id: 1, occurredAt: new Date('2026-11-10T00:00:01.000Z') }),
      ];
      const { service } = setup(rows);

      const page = await service.list(USER_A, { ...defaults, limit: 2 });

      expect(page.items.map((item) => item.id)).toEqual([3, 2]);
      expect(page.nextCursor).toBe(
        encodeCursor({
          occurredAt: new Date('2026-11-10T00:00:02.000Z'),
          id: 2,
        }),
      );
    });

    it('has no nextCursor on a page of exactly limit events without followers', async () => {
      const { service } = setup([event({ id: 2 }), event({ id: 1 })]);

      const page = await service.list(USER_A, { ...defaults, limit: 2 });

      expect(page.items).toHaveLength(2);
      expect(page.nextCursor).toBeNull();
    });

    it('continues strictly after the cursor position, newest first', async () => {
      const { prisma, service } = setup([]);
      const cursor = encodeCursor({
        occurredAt: new Date('2026-11-08T20:01:30.000Z'),
        id: 407,
      });

      await service.list(USER_A, { ...defaults, cursor });

      expect(prisma.historyEvent.findMany.mock.calls[0][0].where).toMatchObject(
        {
          userId: USER_A,
          OR: [
            { occurredAt: { lt: new Date('2026-11-08T20:01:30.000Z') } },
            {
              occurredAt: new Date('2026-11-08T20:01:30.000Z'),
              id: { lt: 407 },
            },
          ],
        },
      );
    });

    it('continues strictly after the cursor position, oldest first', async () => {
      const { prisma, service } = setup([]);
      const cursor = encodeCursor({
        occurredAt: new Date('2026-11-08T20:01:30.000Z'),
        id: 407,
      });

      await service.list(USER_A, { ...defaults, order: 'asc', cursor });

      expect(prisma.historyEvent.findMany.mock.calls[0][0].where).toMatchObject(
        {
          OR: [
            { occurredAt: { gt: new Date('2026-11-08T20:01:30.000Z') } },
            {
              occurredAt: new Date('2026-11-08T20:01:30.000Z'),
              id: { gt: 407 },
            },
          ],
        },
      );
    });

    it('answers 400 INVALID_CURSOR for an unreadable cursor, without reading the database', async () => {
      const { prisma, service } = setup([]);

      await expect(
        service.list(USER_A, { ...defaults, cursor: '***' }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'INVALID_CURSOR' }),
      });
      expect(prisma.historyEvent.findMany).not.toHaveBeenCalled();
    });
  });
});
