import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CatalogQueueService } from './catalog-queue.service';

@Injectable()
export class CatalogSyncScheduler {
  private readonly logger = new Logger(CatalogSyncScheduler.name);

  constructor(private readonly catalogQueue: CatalogQueueService) {}

  @Cron('0 3 * * *', { timeZone: 'UTC' })
  async enqueueNightlyIncrementalSync(): Promise<void> {
    if (process.env.CATALOG_SYNC_SCHEDULE_ENABLED === 'false') return;
    const day = new Date().toISOString().slice(0, 10);
    try {
      await this.catalogQueue.enqueueSync(
        'incremental',
        `catalog-sync-nightly-${day}`,
      );
    } catch (error) {
      this.logger.error(
        'Nightly catalog sync could not be queued',
        error instanceof Error ? error.stack : undefined,
      );
    }
  }
}
