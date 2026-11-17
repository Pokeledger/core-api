import { ServiceUnavailableException } from '@nestjs/common';
import { Queue, QueueEvents } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import { CatalogQueueService } from './catalog-queue.service';

describe('CatalogQueueService', () => {
  const add = jest.fn();
  const closeQueue = jest.fn();
  const waitUntilReady = jest.fn();
  const waitUntilFinished = jest.fn();
  const closeEvents = jest.fn();
  const executeRaw = jest.fn();
  const queryRaw = jest.fn();
  const queue = { add, close: closeQueue } as unknown as Queue;
  const events = {
    close: closeEvents,
    waitUntilReady,
  } as unknown as QueueEvents;
  const prisma = {
    $executeRaw: executeRaw,
    $queryRaw: queryRaw,
  } as unknown as PrismaService;
  let service: CatalogQueueService;

  beforeEach(() => {
    jest.clearAllMocks();
    executeRaw.mockResolvedValue(1);
    queryRaw.mockResolvedValue([]);
    waitUntilReady.mockResolvedValue(undefined);
    closeQueue.mockResolvedValue(undefined);
    closeEvents.mockResolvedValue(undefined);
    service = new CatalogQueueService(queue, events, prisma);
  });

  it('creates a durable run row and enqueues sync with that run ID', async () => {
    add.mockResolvedValue({});
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);

    try {
      await expect(service.enqueueSync('full', 'run-123')).resolves.toEqual({
        runId: 'run-123-1700000000000',
      });
    } finally {
      now.mockRestore();
    }

    expect(executeRaw).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledWith(
      'sync',
      { mode: 'full' },
      expect.objectContaining({
        jobId: 'run-123',
        timestamp: 1_700_000_000_000,
        attempts: 3,
      }),
    );
  });

  it('records a failed run when Redis rejects the job', async () => {
    const error = new Error('Redis unavailable');
    add.mockRejectedValue(error);

    await expect(service.enqueueSync('incremental', 'run-456')).rejects.toBe(
      error,
    );

    expect(executeRaw).toHaveBeenCalledTimes(2);
  });

  it('returns unavailable when verification times out or the job fails', async () => {
    waitUntilFinished.mockRejectedValue(new Error('timeout'));
    add.mockResolvedValue({ waitUntilFinished });
    await expect(
      service.verify({ type: 'card', id: 'base1-1' }),
    ).resolves.toEqual({ status: 'unavailable' });
  });

  it('bounds the entire verification wait when Redis never becomes ready', async () => {
    jest.useFakeTimers();
    waitUntilReady.mockReturnValue(new Promise(() => {}));
    try {
      const result = service.verify({ type: 'card', id: 'base1-1' });
      await jest.advanceTimersByTimeAsync(3_000);
      await expect(result).resolves.toEqual({ status: 'unavailable' });
    } finally {
      jest.useRealTimers();
    }
  });

  it('passes through only valid verification results', async () => {
    waitUntilFinished.mockResolvedValue({ status: 'found', id: 'base1-1' });
    add.mockResolvedValue({ waitUntilFinished });
    await expect(
      service.verify({ type: 'card', id: 'base1-1' }),
    ).resolves.toEqual({ status: 'found', id: 'base1-1' });
  });

  it('reads the durable sync run by ID', async () => {
    const run = { id: 'run-123', status: 'completed' };
    queryRaw.mockResolvedValue([run]);
    await expect(service.getSyncRun('run-123')).resolves.toEqual(run);
  });

  it('rejects sync submission when Redis is not configured', async () => {
    service = new CatalogQueueService(null, null, prisma);
    await expect(service.enqueueSync('full')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('closes the queue and event connections at shutdown', async () => {
    await service.onModuleDestroy();
    expect(closeQueue).toHaveBeenCalledTimes(1);
    expect(closeEvents).toHaveBeenCalledTimes(1);
  });
});
