import { Logger } from '@nestjs/common';
import {
  FirstCallProfile,
  KNOWN_ACCOUNTS_MAX,
  KNOWN_ACCOUNT_TTL_MS,
} from './first-call-profile';
import type { ProfileDirectory } from '../social/profile-directory.service';
import type { AuthenticatedSession } from './session';

const session = (
  userId = '11111111-1111-4111-8111-111111111111',
  username = 'TrainerA',
): AuthenticatedSession => ({ userId, username, role: 'user' });

const setup = (ensure = jest.fn().mockResolvedValue(undefined)) => ({
  ensure,
  firstCall: new FirstCallProfile({ ensure } as unknown as ProfileDirectory),
});

describe('FirstCallProfile', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('creates the profile on the first call of an account', async () => {
    const { ensure, firstCall } = setup();

    await firstCall.ensureOnce(session());

    expect(ensure).toHaveBeenCalledTimes(1);
    expect(ensure).toHaveBeenCalledWith(session());
  });

  it('asks the database only once for many calls of the same account', async () => {
    const { ensure, firstCall } = setup();

    await firstCall.ensureOnce(session());
    await firstCall.ensureOnce(session());
    await firstCall.ensureOnce(session());

    expect(ensure).toHaveBeenCalledTimes(1);
  });

  it('treats two accounts separately', async () => {
    const { ensure, firstCall } = setup();

    await firstCall.ensureOnce(session());
    await firstCall.ensureOnce(
      session('22222222-2222-4222-8222-222222222222', 'TrainerB'),
    );

    expect(ensure).toHaveBeenCalledTimes(2);
  });

  it('shares one database call between simultaneous first calls', async () => {
    let finish: () => void = () => undefined;
    const ensure = jest.fn(
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    const { firstCall } = setup(ensure);

    const calls = [
      firstCall.ensureOnce(session()),
      firstCall.ensureOnce(session()),
      firstCall.ensureOnce(session()),
    ];
    finish();
    await Promise.all(calls);

    expect(ensure).toHaveBeenCalledTimes(1);
  });

  it('aligns the profile again when the username of the session changes', async () => {
    const { ensure, firstCall } = setup();

    await firstCall.ensureOnce(session(undefined, 'OldName'));
    await firstCall.ensureOnce(session(undefined, 'NewName'));
    await firstCall.ensureOnce(session(undefined, 'NewName'));

    expect(ensure).toHaveBeenCalledTimes(2);
    expect(ensure).toHaveBeenLastCalledWith(session(undefined, 'NewName'));
  });

  it('checks the profile again after the memory delay', async () => {
    jest.useFakeTimers();
    const { ensure, firstCall } = setup();

    await firstCall.ensureOnce(session());
    jest.advanceTimersByTime(KNOWN_ACCOUNT_TTL_MS - 1);
    await firstCall.ensureOnce(session());
    expect(ensure).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(2);
    await firstCall.ensureOnce(session());
    expect(ensure).toHaveBeenCalledTimes(2);
  });

  it('forgets the oldest account when the memory is full', async () => {
    const { ensure, firstCall } = setup();
    const id = (n: number) =>
      `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

    for (let n = 0; n <= KNOWN_ACCOUNTS_MAX; n += 1) {
      await firstCall.ensureOnce(session(id(n), `Trainer${n}`));
    }
    await firstCall.ensureOnce(session(id(1), 'Trainer1'));
    expect(ensure).toHaveBeenCalledTimes(KNOWN_ACCOUNTS_MAX + 1);

    await firstCall.ensureOnce(session(id(0), 'Trainer0'));
    expect(ensure).toHaveBeenCalledTimes(KNOWN_ACCOUNTS_MAX + 2);
  });

  it('does not block the request and tries again next time when the database fails', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const ensure = jest
      .fn()
      .mockRejectedValueOnce(new Error('db down'))
      .mockResolvedValue(undefined);
    const { firstCall } = setup(ensure);

    await expect(firstCall.ensureOnce(session())).resolves.toBeUndefined();
    await firstCall.ensureOnce(session());
    await firstCall.ensureOnce(session());

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(session().userId),
      expect.stringContaining('db down'),
    );
    expect(ensure).toHaveBeenCalledTimes(2);
  });
});
