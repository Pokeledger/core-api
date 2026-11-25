import { BullmqVerifyClient } from './bullmq-verify-client';
import type { VerifyConnection } from './bullmq-verify-client';

const DEADLINE_MS = 40;

// Les doublures sont gardées à part : les relire depuis l'objet serait une méthode non liée.
function workingConnection(result: unknown = { status: 'found' }) {
  const submitAndWait = jest.fn().mockResolvedValue(result);
  const close = jest.fn().mockResolvedValue(undefined);
  const connection: VerifyConnection = { submitAndWait, close };
  return { connection, submitAndWait, close };
}

describe('BullmqVerifyClient', () => {
  it('returns the job result', async () => {
    const { connection, submitAndWait } = workingConnection({
      status: 'absent',
    });
    const client = new BullmqVerifyClient('redis://x', () =>
      Promise.resolve(connection),
    );

    await expect(client.run({ type: 'card' }, DEADLINE_MS)).resolves.toEqual({
      status: 'absent',
    });
    expect(submitAndWait).toHaveBeenCalledWith({ type: 'card' }, DEADLINE_MS);
  });

  it('fails within the deadline when Redis never becomes ready', async () => {
    const client = new BullmqVerifyClient(
      'redis://x',
      () => new Promise<VerifyConnection>(() => undefined),
    );
    const startedAt = Date.now();

    await expect(client.run({}, DEADLINE_MS)).rejects.toThrow('verify_timeout');
    expect(Date.now() - startedAt).toBeLessThan(DEADLINE_MS * 10);
  });

  it('fails within the deadline when adding the job hangs', async () => {
    const connection: VerifyConnection = {
      submitAndWait: () => new Promise(() => undefined),
      close: () => Promise.resolve(),
    };
    const client = new BullmqVerifyClient('redis://x', () =>
      Promise.resolve(connection),
    );

    await expect(client.run({}, DEADLINE_MS)).rejects.toThrow('verify_timeout');
  });

  it('opens a fresh connection after a failed open instead of reusing a broken one', async () => {
    const { connection: good } = workingConnection({ status: 'found' });
    const connect = jest
      .fn()
      .mockRejectedValueOnce(new Error('redis down'))
      .mockResolvedValueOnce(good);
    const client = new BullmqVerifyClient('redis://x', connect);

    await expect(client.run({}, DEADLINE_MS)).rejects.toThrow('redis down');
    await expect(client.run({}, DEADLINE_MS)).resolves.toEqual({
      status: 'found',
    });
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it('shares one connection attempt between concurrent calls', async () => {
    const { connection, submitAndWait } = workingConnection();
    const connect = jest.fn().mockResolvedValue(connection);
    const client = new BullmqVerifyClient('redis://x', connect);

    await Promise.all([
      client.run({ n: 1 }, DEADLINE_MS),
      client.run({ n: 2 }, DEADLINE_MS),
    ]);

    expect(connect).toHaveBeenCalledTimes(1);
    expect(submitAndWait).toHaveBeenCalledTimes(2);
  });

  it('closes the open connection on close()', async () => {
    const { connection, close } = workingConnection();
    const client = new BullmqVerifyClient('redis://x', () =>
      Promise.resolve(connection),
    );
    await client.run({}, DEADLINE_MS);

    await client.close();

    expect(close).toHaveBeenCalledTimes(1);
  });

  it('does not wait for a connection that is still opening when closing', async () => {
    const client = new BullmqVerifyClient(
      'redis://x',
      () => new Promise<VerifyConnection>(() => undefined),
    );
    void client.run({}, DEADLINE_MS).catch(() => undefined);

    await expect(client.close()).resolves.toBeUndefined();
  });

  describe('countInWindow (P2A26E1-210)', () => {
    it('counts through the connection already used for the jobs', async () => {
      const countInWindow = jest
        .fn()
        .mockResolvedValue({ count: 4, retryAfterSeconds: 33 });
      const connect = jest.fn().mockResolvedValue({
        submitAndWait: jest.fn(),
        countInWindow,
        close: jest.fn(),
      } satisfies VerifyConnection);
      const client = new BullmqVerifyClient('redis://x', connect);

      await expect(client.countInWindow('k', 60)).resolves.toEqual({
        count: 4,
        retryAfterSeconds: 33,
      });
      await client.countInWindow('k', 60);

      expect(countInWindow).toHaveBeenCalledWith('k', 60);
      expect(connect).toHaveBeenCalledTimes(1);
    });

    it('fails when the connection cannot count', async () => {
      const { connection } = workingConnection();
      const client = new BullmqVerifyClient('redis://x', () =>
        Promise.resolve(connection),
      );

      await expect(client.countInWindow('k', 60)).rejects.toThrow(
        'verify_count_unsupported',
      );
    });

    it('fails within one second when Redis does not answer', async () => {
      const client = new BullmqVerifyClient(
        'redis://x',
        () => new Promise<VerifyConnection>(() => undefined),
      );
      const startedAt = Date.now();

      await expect(client.countInWindow('k', 60)).rejects.toThrow(
        'verify_timeout',
      );
      expect(Date.now() - startedAt).toBeLessThan(3000);
    });
  });
});
