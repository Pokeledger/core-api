import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { AccountPurgeService } from './account-purge.service';

// Passage toutes les minutes : une suppression de compte est purgée dans la minute qui suit.
// ACCOUNT_PURGE_ENABLED=false le coupe (tests, instance de lecture).
@Injectable()
export class AccountPurgeScheduler {
  private readonly logger = new Logger(AccountPurgeScheduler.name);
  private running = false;

  constructor(private readonly purges: AccountPurgeService) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async purgeDeletedAccounts(): Promise<void> {
    if (process.env.ACCOUNT_PURGE_ENABLED === 'false' || this.running) return;
    this.running = true;
    try {
      const { purged, failed } = await this.purges.purgePending();
      if (purged || failed) {
        this.logger.log(`Account purge: ${purged} purged, ${failed} failed`);
      }
    } catch (error) {
      // Table auth.account_deletions absente (Auth pas encore migré) ou base indisponible.
      this.logger.error(
        'Account purge pass failed',
        error instanceof Error ? error.stack : undefined,
      );
    } finally {
      this.running = false;
    }
  }
}
