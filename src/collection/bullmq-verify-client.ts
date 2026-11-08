import { Queue, QueueEvents } from 'bullmq';
import type { VerifyJobClient } from './queue-catalog-verifier';

// Memes noms que le worker de catalog-sync (voir son README, section transport).
export const CATALOG_QUEUE = 'catalog-sync';
export const VERIFY_JOB = 'verify';
const RETENTION_SECONDS = 3600;

// Client BullMQ reel. Les connexions ne s'ouvrent qu'au premier verify et se
// ferment a l'arret de Core.
export class BullmqVerifyClient implements VerifyJobClient {
  private connections: { queue: Queue; events: QueueEvents } | undefined;

  constructor(private readonly redisUrl: string) {}

  async run(data: unknown, timeoutMs: number): Promise<unknown> {
    const { queue, events } = await this.open();
    const job = await queue.add(VERIFY_JOB, data, {
      // Garder le job un moment : le supprimer a la fin pourrait le faire
      // disparaitre avant que Core ait lu son resultat.
      removeOnComplete: { age: RETENTION_SECONDS },
      removeOnFail: { age: RETENTION_SECONDS },
    });
    return job.waitUntilFinished(events, timeoutMs);
  }

  async close(): Promise<void> {
    const connections = this.connections;
    this.connections = undefined;
    if (!connections) return;
    await Promise.all([connections.queue.close(), connections.events.close()]);
  }

  private async open() {
    if (!this.connections) {
      const connection = { url: this.redisUrl };
      const events = new QueueEvents(CATALOG_QUEUE, { connection });
      this.connections = {
        queue: new Queue(CATALOG_QUEUE, { connection }),
        events,
      };
      await events.waitUntilReady();
    }
    return this.connections;
  }
}
