import { QueueCatalogVerifier } from './queue-catalog-verifier';
import type { VerifyJobClient } from './queue-catalog-verifier';

function clientReturning(result: unknown) {
  const calls: Array<{ data: unknown; timeoutMs: number }> = [];
  const client: VerifyJobClient = {
    run: (data, timeoutMs) => {
      calls.push({ data, timeoutMs });
      return Promise.resolve(result);
    },
  };
  return { client, calls };
}

describe('QueueCatalogVerifier', () => {
  it('sends the verify job for the card id and waits at most 3 seconds', async () => {
    const { client, calls } = clientReturning({ status: 'absent' });

    await new QueueCatalogVerifier(client).verifyCard('swsh3-136');

    expect(calls).toEqual([
      { data: { type: 'card', id: 'swsh3-136' }, timeoutMs: 3000 },
    ]);
  });

  it.each(['found', 'absent', 'unavailable'])(
    'passes the %s verdict through',
    async (status) => {
      const { client } = clientReturning({ status, id: 'swsh3-136' });

      await expect(
        new QueueCatalogVerifier(client).verifyCard('swsh3-136'),
      ).resolves.toEqual({ status });
    },
  );

  it.each([
    ['an unknown status', { status: 'maybe' }],
    ['a missing status', {}],
    ['null', null],
    ['a string', 'found'],
  ])('turns %s into unavailable', async (_label, result) => {
    const { client } = clientReturning(result);

    await expect(
      new QueueCatalogVerifier(client).verifyCard('swsh3-136'),
    ).resolves.toEqual({ status: 'unavailable' });
  });

  it('turns a timeout or any job error into unavailable, never absent', async () => {
    const client: VerifyJobClient = {
      run: () => Promise.reject(new Error('timed out after 3000ms')),
    };

    await expect(
      new QueueCatalogVerifier(client).verifyCard('swsh3-136'),
    ).resolves.toEqual({ status: 'unavailable' });
  });

  it.each(['.', '..', 'x'.repeat(201)])(
    'answers absent without a job for the id %p, which no provider can have',
    async (cardId) => {
      const { client, calls } = clientReturning({ status: 'found' });

      await expect(
        new QueueCatalogVerifier(client).verifyCard(cardId),
      ).resolves.toEqual({ status: 'absent' });
      expect(calls).toEqual([]);
    },
  );

  it('closes the transport when Core shuts down', async () => {
    const close = jest.fn().mockResolvedValue(undefined);
    const client: VerifyJobClient = { run: () => Promise.resolve({}), close };

    await new QueueCatalogVerifier(client).onModuleDestroy();

    expect(close).toHaveBeenCalledTimes(1);
  });

  it('shuts down quietly when the transport has nothing to close', async () => {
    const { client } = clientReturning({});

    await expect(
      new QueueCatalogVerifier(client).onModuleDestroy(),
    ).resolves.toBeUndefined();
  });

  it('sends the criteria job for a card without a provider id', async () => {
    const { client, calls } = clientReturning({ status: 'absent' });

    const verdict = await new QueueCatalogVerifier(client).verifyCardByCriteria(
      {
        setId: 'swsh3',
        name: 'Eevee',
        number: '136',
      },
    );

    expect(verdict).toEqual({ status: 'absent' });
    expect(calls).toEqual([
      {
        data: {
          type: 'card',
          criteria: { setId: 'swsh3', name: 'Eevee', number: '136' },
        },
        timeoutMs: 3000,
      },
    ]);
  });

  it('turns a failing criteria job into unavailable', async () => {
    const client: VerifyJobClient = {
      run: () => Promise.reject(new Error('timeout')),
    };

    await expect(
      new QueueCatalogVerifier(client).verifyCardByCriteria({
        setId: 'swsh3',
        name: 'Eevee',
        number: '136',
      }),
    ).resolves.toEqual({ status: 'unavailable' });
  });

  it('can count in Redis only when its transport can', async () => {
    const countInWindow = jest
      .fn()
      .mockResolvedValue({ count: 1, retryAfterSeconds: 60 });
    const withCounter = new QueueCatalogVerifier({
      run: () => Promise.resolve({}),
      countInWindow,
    });
    const without = new QueueCatalogVerifier({
      run: () => Promise.resolve({}),
    });

    await expect(withCounter.countInWindow?.('k', 60)).resolves.toEqual({
      count: 1,
      retryAfterSeconds: 60,
    });
    expect(without.countInWindow).toBeUndefined();
  });
});
