import { Logger } from '@nestjs/common';
import { AccountPurgeScheduler } from './account-purge.scheduler';
import type { AccountPurgeService } from './account-purge.service';

describe('AccountPurgeScheduler (P2A26E1-199)', () => {
  const original = process.env.ACCOUNT_PURGE_ENABLED;
  afterEach(() => {
    if (original === undefined) delete process.env.ACCOUNT_PURGE_ENABLED;
    else process.env.ACCOUNT_PURGE_ENABLED = original;
    jest.restoreAllMocks();
  });

  const schedulerWith = (purgePending: jest.Mock) =>
    new AccountPurgeScheduler({
      purgePending,
    } as unknown as AccountPurgeService);

  it('runs a purge pass', async () => {
    const purgePending = jest.fn().mockResolvedValue({ purged: 1, failed: 0 });
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    await schedulerWith(purgePending).purgeDeletedAccounts();
    expect(purgePending).toHaveBeenCalledTimes(1);
  });

  it('does nothing when ACCOUNT_PURGE_ENABLED=false', async () => {
    process.env.ACCOUNT_PURGE_ENABLED = 'false';
    const purgePending = jest.fn();
    await schedulerWith(purgePending).purgeDeletedAccounts();
    expect(purgePending).not.toHaveBeenCalled();
  });

  it('never throws, so a failing pass does not stop the next one', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const purgePending = jest
      .fn()
      .mockRejectedValueOnce(
        new Error('relation "auth.account_deletions" does not exist'),
      )
      .mockResolvedValueOnce({ purged: 0, failed: 0 });
    const scheduler = schedulerWith(purgePending);
    await expect(scheduler.purgeDeletedAccounts()).resolves.toBeUndefined();
    await scheduler.purgeDeletedAccounts();
    expect(purgePending).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('never overlaps two passes', async () => {
    let release!: () => void;
    const purgePending = jest.fn(
      () =>
        new Promise(
          (resolve) => (release = () => resolve({ purged: 0, failed: 0 })),
        ),
    );
    const scheduler = schedulerWith(purgePending);
    const first = scheduler.purgeDeletedAccounts();
    await scheduler.purgeDeletedAccounts();
    release();
    await first;
    expect(purgePending).toHaveBeenCalledTimes(1);
  });
});
