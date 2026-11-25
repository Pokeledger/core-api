import { encodeCursor } from './history-cursor';
import { HistoryService } from './history.service';

const USER_A = '11111111-1111-4111-8111-111111111111';

function movement(over: Record<string, unknown> = {}) {
  return {
    id: 411,
    userId: USER_A,
    type: 'acquisition',
    occurredAt: new Date('2026-11-10T14:22:05.000Z'),
    cardId: 'sv3pt5-133',
    finish: 'holo',
    previousFinish: null,
    quantityDelta: 2,
    scanned: false,
    card: {
      id: 'sv3pt5-133',
      name: 'Eevee',
      collectionNumber: '133',
      set: { name: '151' },
    },
    ...over,
  };
}

const SUMMARY = {
  copiesAdded: 214,
  cardsCreated: 160,
  cardsUpdated: 40,
  unrecognized: 3,
};

function importEvent(over: Record<string, unknown> = {}) {
  return {
    id: 412,
    userId: USER_A,
    importId: '9d2a3a52-0000-4000-8000-000000000001',
    occurredAt: new Date('2026-11-10T19:04:12.000Z'),
    summary: SUMMARY,
    ...over,
  };
}

function setup(sources: { movements?: unknown[]; imports?: unknown[] } = {}) {
  const prisma = {
    movementEvent: {
      findMany: jest.fn().mockResolvedValue(sources.movements ?? []),
    },
    importEvent: {
      findMany: jest.fn().mockResolvedValue(sources.imports ?? []),
    },
  };
  return { prisma, service: new HistoryService(prisma as never) };
}

const defaults = { limit: 20, order: 'desc', type: undefined } as const;
const at = (second: number) =>
  new Date(`2026-11-10T00:00:${String(second).padStart(2, '0')}.000Z`);

describe('HistoryService.list', () => {
  it('answers an empty history with 200 data, not an error', async () => {
    const { service } = setup();

    await expect(service.list(USER_A, defaults)).resolves.toEqual({
      items: [],
      nextCursor: null,
    });
  });

  it('only reads the events of the session user, in both tables', async () => {
    const { prisma, service } = setup();

    await service.list(USER_A, defaults);

    expect(prisma.movementEvent.findMany.mock.calls[0][0].where).toMatchObject({
      userId: USER_A,
    });
    expect(prisma.importEvent.findMany.mock.calls[0][0].where).toMatchObject({
      userId: USER_A,
    });
  });

  it('orders each table by date then id, newest first, and asks one more row than the limit', async () => {
    const { prisma, service } = setup();

    await service.list(USER_A, { ...defaults, limit: 5 });

    for (const table of [prisma.movementEvent, prisma.importEvent]) {
      expect(table.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
          take: 6,
        }),
      );
    }
  });

  it('reverses both directions with order=asc', async () => {
    const { prisma, service } = setup();

    await service.list(USER_A, { ...defaults, order: 'asc' });

    expect(prisma.movementEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      }),
    );
  });

  it('answers a movement in the contract shape: ISO date, card, finish, delta', async () => {
    const { service } = setup({ movements: [movement()] });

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
        scanned: false,
      },
    ]);
  });

  // P2A26E1-201 : `scanned` n'a de sens que pour une acquisition ; ailleurs il est absent.
  it('answers scanned: true for a scanned acquisition', async () => {
    const { service } = setup({ movements: [movement({ scanned: true })] });

    const page = await service.list(USER_A, defaults);

    expect(page.items[0]).toMatchObject({ type: 'acquisition', scanned: true });
  });

  it.each(['removal', 'correction'])(
    'leaves scanned out of a %s event',
    async (type) => {
      const { service } = setup({
        movements: [movement({ type, quantityDelta: -1 })],
      });

      const page = await service.list(USER_A, defaults);

      expect(page.items[0]).not.toHaveProperty('scanned');
    },
  );

  it('adds previousFinish only for a finish correction', async () => {
    const { service } = setup({
      movements: [
        movement({
          id: 409,
          type: 'correction',
          finish: 'reverse',
          previousFinish: 'normal',
          quantityDelta: 1,
        }),
      ],
    });

    const page = await service.list(USER_A, defaults);

    expect(page.items[0]).toMatchObject({
      type: 'correction',
      finish: 'reverse',
      previousFinish: 'normal',
      quantityDelta: 1,
    });
  });

  it('answers an import with its summary and no card, finish or delta', async () => {
    const { service } = setup({ imports: [importEvent()] });

    const page = await service.list(USER_A, defaults);

    expect(page.items).toEqual([
      {
        id: 412,
        type: 'import',
        occurredAt: '2026-11-10T19:04:12.000Z',
        summary: SUMMARY,
      },
    ]);
  });

  it('keeps a card without set or number with null-free optional fields', async () => {
    const { service } = setup({
      movements: [
        movement({
          card: {
            id: 'local-1',
            name: 'Ma carte',
            collectionNumber: null,
            set: null,
          },
        }),
      ],
    });

    const page = await service.list(USER_A, defaults);

    expect(page.items[0].card).toEqual({ id: 'local-1', name: 'Ma carte' });
  });

  describe('one flow from two tables (movements and imports)', () => {
    it('mixes both tables newest first, by date then id', async () => {
      const { service } = setup({
        movements: [
          movement({ id: 5, occurredAt: at(5) }),
          movement({ id: 2, occurredAt: at(2) }),
        ],
        imports: [importEvent({ id: 4, occurredAt: at(4) })],
      });

      const page = await service.list(USER_A, defaults);

      expect(page.items.map((event) => [event.id, event.type])).toEqual([
        [5, 'acquisition'],
        [4, 'import'],
        [2, 'acquisition'],
      ]);
    });

    it('mixes both tables oldest first with order=asc', async () => {
      const { service } = setup({
        movements: [movement({ id: 2, occurredAt: at(2) })],
        imports: [importEvent({ id: 4, occurredAt: at(4) })],
      });

      const page = await service.list(USER_A, { ...defaults, order: 'asc' });

      expect(page.items.map((event) => event.id)).toEqual([2, 4]);
    });

    it('breaks a tie on the date by id, so the order is total', async () => {
      const { service } = setup({
        movements: [movement({ id: 8, occurredAt: at(9) })],
        imports: [importEvent({ id: 9, occurredAt: at(9) })],
      });

      const page = await service.list(USER_A, defaults);

      expect(page.items.map((event) => event.id)).toEqual([9, 8]);
    });

    it('type=import reads only the imports', async () => {
      const { prisma, service } = setup({ imports: [importEvent()] });

      await service.list(USER_A, { ...defaults, type: 'import' });

      expect(prisma.movementEvent.findMany).not.toHaveBeenCalled();
      expect(prisma.importEvent.findMany).toHaveBeenCalledTimes(1);
    });

    it.each(['acquisition', 'removal', 'correction'] as const)(
      'type=%s reads only the movements of that type',
      async (type) => {
        const { prisma, service } = setup();

        await service.list(USER_A, { ...defaults, type });

        expect(prisma.importEvent.findMany).not.toHaveBeenCalled();
        expect(
          prisma.movementEvent.findMany.mock.calls[0][0].where,
        ).toMatchObject({ userId: USER_A, type });
      },
    );
  });

  describe('pagination by cursor (RM-HIS-05)', () => {
    it('gives a nextCursor when there is one more event than the limit, and drops it', async () => {
      const { service } = setup({
        movements: [
          movement({ id: 3, occurredAt: at(3) }),
          movement({ id: 1, occurredAt: at(1) }),
        ],
        imports: [importEvent({ id: 2, occurredAt: at(2) })],
      });

      const page = await service.list(USER_A, { ...defaults, limit: 2 });

      expect(page.items.map((event) => event.id)).toEqual([3, 2]);
      expect(page.nextCursor).toBe(encodeCursor({ occurredAt: at(2), id: 2 }));
    });

    it('has no nextCursor on a page of exactly limit events without followers', async () => {
      const { service } = setup({
        movements: [movement({ id: 2, occurredAt: at(2) })],
        imports: [importEvent({ id: 1, occurredAt: at(1) })],
      });

      const page = await service.list(USER_A, { ...defaults, limit: 2 });

      expect(page.items).toHaveLength(2);
      expect(page.nextCursor).toBeNull();
    });

    it('continues strictly after the cursor position in both tables, newest first', async () => {
      const { prisma, service } = setup();
      const cursor = encodeCursor({
        occurredAt: new Date('2026-11-08T20:01:30.000Z'),
        id: 407,
      });
      const expected = {
        OR: [
          { occurredAt: { lt: new Date('2026-11-08T20:01:30.000Z') } },
          { occurredAt: new Date('2026-11-08T20:01:30.000Z'), id: { lt: 407 } },
        ],
      };

      await service.list(USER_A, { ...defaults, cursor });

      expect(
        prisma.movementEvent.findMany.mock.calls[0][0].where,
      ).toMatchObject(expected);
      expect(prisma.importEvent.findMany.mock.calls[0][0].where).toMatchObject(
        expected,
      );
    });

    it('continues strictly after the cursor position, oldest first', async () => {
      const { prisma, service } = setup();
      const cursor = encodeCursor({
        occurredAt: new Date('2026-11-08T20:01:30.000Z'),
        id: 407,
      });

      await service.list(USER_A, { ...defaults, order: 'asc', cursor });

      expect(prisma.importEvent.findMany.mock.calls[0][0].where).toMatchObject({
        OR: [
          { occurredAt: { gt: new Date('2026-11-08T20:01:30.000Z') } },
          { occurredAt: new Date('2026-11-08T20:01:30.000Z'), id: { gt: 407 } },
        ],
      });
    });

    it('answers 400 INVALID_CURSOR for an unreadable cursor, without reading the database', async () => {
      const { prisma, service } = setup();

      await expect(
        service.list(USER_A, { ...defaults, cursor: '***' }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'INVALID_CURSOR' }),
      });
      expect(prisma.movementEvent.findMany).not.toHaveBeenCalled();
      expect(prisma.importEvent.findMany).not.toHaveBeenCalled();
    });
  });
});
