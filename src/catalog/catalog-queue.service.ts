import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Queue, QueueEvents } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export const CATALOG_QUEUE_NAME = 'catalog-sync';
export const CATALOG_QUEUE_TOKEN = Symbol('CATALOG_QUEUE');
export const CATALOG_QUEUE_EVENTS_TOKEN = Symbol('CATALOG_QUEUE_EVENTS');

export type SyncMode = 'full' | 'incremental';
export type VerifyRequest =
  | { type: 'card' | 'set'; id: string }
  | {
      type: 'card';
      criteria: { setId: string; name: string; number: string };
    };
export type VerifyResult =
  | { status: 'found'; id: string }
  | { status: 'absent' | 'unavailable' };

export interface SyncRunRow {
  id: string;
  mode: SyncMode;
  status: string;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
  counters: unknown;
  error: unknown;
  checkpoint: unknown;
}

function redisConnection(): { url: string } | undefined {
  const value = process.env.REDIS_URL?.trim();
  if (!value) return undefined;
  const url = new URL(value);
  if (!['redis:', 'rediss:'].includes(url.protocol)) {
    throw new Error('REDIS_URL must use redis:// or rediss://');
  }
  return { url: value };
}

export function createCatalogQueue(): Queue | null {
  const connection = redisConnection();
  return connection
    ? new Queue(CATALOG_QUEUE_NAME, { connection })
    : null;
}

export function createCatalogQueueEvents(): QueueEvents | null {
  const connection = redisConnection();
  return connection
    ? new QueueEvents(CATALOG_QUEUE_NAME, { connection })
    : null;
}

@Injectable()
export class CatalogQueueService implements OnModuleDestroy {
  private readonly logger = new Logger(CatalogQueueService.name);

  constructor(
    @Inject(CATALOG_QUEUE_TOKEN) private readonly queue: Queue | null,
    @Inject(CATALOG_QUEUE_EVENTS_TOKEN)
    private readonly events: QueueEvents | null,
    private readonly prisma: PrismaService,
  ) {}

  async enqueueSync(
    mode: SyncMode,
    jobId: string = randomUUID(),
  ): Promise<{ runId: string }> {
    const queue = this.requireQueue();
    const timestamp = Date.now();
    // catalog-sync construit le même identifiant avec job.id + job.timestamp.
    const runId = `${jobId}-${timestamp}`;
    await this.prisma.$executeRaw(
      Prisma.sql`INSERT INTO catalog.sync_runs (id, mode, status, counters)
        VALUES (${runId}, CAST(${mode} AS catalog.sync_mode),
          'queued'::catalog.sync_status, '{}'::jsonb)
        ON CONFLICT (id) DO NOTHING`,
    );

    try {
      await queue.add('sync', { mode }, {
        jobId,
        timestamp,
        attempts: 3,
        backoff: { type: 'exponential', delay: 1_000 },
        removeOnComplete: 100,
        removeOnFail: 1000,
      });
    } catch (error) {
      await this.prisma.$executeRaw(
        Prisma.sql`UPDATE catalog.sync_runs
          SET status = 'failed'::catalog.sync_status,
              finished_at = now(),
              error = ${JSON.stringify({ code: 'queue_unavailable' })}::jsonb
          WHERE id = ${runId}`,
      );
      throw error;
    }
    return { runId };
  }

  async verify(input: VerifyRequest): Promise<VerifyResult> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        (async (): Promise<VerifyResult> => {
          const queue = this.requireQueue();
          const events = this.events;
          if (!events) throw new Error('REDIS_URL is not configured');
          await events.waitUntilReady();
          const job = await queue.add('verify', input, {
            removeOnComplete: 100,
            removeOnFail: 1000,
          });
          const result = (await job.waitUntilFinished(events, 3_000)) as
            | VerifyResult
            | undefined;
          if (
            result?.status === 'found' &&
            typeof result.id === 'string' &&
            result.id.length > 0
          ) {
            return result;
          }
          if (result?.status === 'absent') return result;
          return { status: 'unavailable' };
        })(),
        new Promise<VerifyResult>((resolve) => {
          timeout = setTimeout(() => resolve({ status: 'unavailable' }), 3_000);
        }),
      ]);
    } catch {
      this.logger.warn('Catalog verification did not complete successfully');
      return { status: 'unavailable' };
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  async getSyncRun(id: string): Promise<SyncRunRow | null> {
    const rows = await this.prisma.$queryRaw<SyncRunRow[]>(
      Prisma.sql`SELECT id, mode, status, created_at, started_at, finished_at,
          counters, error, checkpoint
        FROM catalog.sync_runs WHERE id = ${id}`,
    );
    return rows[0] ?? null;
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all([
      this.queue?.close(),
      this.events?.close(),
    ]);
  }

  private requireQueue(): Queue {
    if (!this.queue) {
      throw new ServiceUnavailableException('REDIS_URL is not configured');
    }
    return this.queue;
  }
}
