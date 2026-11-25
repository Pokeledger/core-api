import { Logger } from '@nestjs/common';
import { TooManyRequestsException } from '../common/api-errors';
import {
  CatalogVerifyRateLimiter,
  MemoryWindowCounter,
  RemoteWindowCounter,
  createCatalogVerifyRateLimiter,
  readMaxPerMinute,
} from './catalog-verify-rate-limiter';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';

function setup(max = 30) {
  const clock = { now: 1_000_000 };
  const limiter = new CatalogVerifyRateLimiter(
    new MemoryWindowCounter(() => clock.now),
    max,
  );
  return { clock, limiter };
}

describe('CatalogVerifyRateLimiter', () => {
  it('lets 30 verifications through and blocks the 31st with a 429', async () => {
    const { limiter } = setup();

    for (let i = 0; i < 30; i += 1) {
      await expect(limiter.consume(USER_A)).resolves.toBeUndefined();
    }
    const blocked = limiter.consume(USER_A);

    await expect(blocked).rejects.toBeInstanceOf(TooManyRequestsException);
    await expect(blocked).rejects.toMatchObject({
      status: 429,
      response: expect.objectContaining({
        message: 'Too many catalog verifications, try again later',
      }),
    });
  });

  it('tells the client how many seconds to wait', async () => {
    const { clock, limiter } = setup(1);
    await limiter.consume(USER_A);
    clock.now += 20_000;

    await expect(limiter.consume(USER_A)).rejects.toMatchObject({
      response: expect.objectContaining({ retryAfterSeconds: 40 }),
    });
  });

  it('starts again from zero once the 60 seconds are over', async () => {
    const { clock, limiter } = setup();
    for (let i = 0; i < 30; i += 1) await limiter.consume(USER_A);
    await expect(limiter.consume(USER_A)).rejects.toBeDefined();

    clock.now += 59_999;
    await expect(limiter.consume(USER_A)).rejects.toBeDefined();
    clock.now += 1;

    for (let i = 0; i < 30; i += 1) {
      await expect(limiter.consume(USER_A)).resolves.toBeUndefined();
    }
    await expect(limiter.consume(USER_A)).rejects.toBeDefined();
  });

  it('counts each account on its own', async () => {
    const { limiter } = setup();
    for (let i = 0; i < 30; i += 1) await limiter.consume(USER_A);
    await expect(limiter.consume(USER_A)).rejects.toBeDefined();

    await expect(limiter.consume(USER_B)).resolves.toBeUndefined();
  });

  it('forgets old accounts so memory does not grow forever', async () => {
    const clock = { now: 1_000_000 };
    const counter = new MemoryWindowCounter(() => clock.now);
    for (let i = 0; i < 1500; i += 1) await counter.hit(`user-${i}`, 60);
    clock.now += 61_000;

    await counter.hit('someone-new', 60);

    expect(counter.size).toBe(1);
  });
});

describe('RemoteWindowCounter', () => {
  it('uses the shared Redis count and the remaining seconds', async () => {
    const countInWindow = jest
      .fn()
      .mockResolvedValue({ count: 7, retryAfterSeconds: 12 });
    const counter = new RemoteWindowCounter(
      { countInWindow },
      new MemoryWindowCounter(),
    );

    await expect(counter.hit('k', 60)).resolves.toEqual({
      count: 7,
      retryAfterSeconds: 12,
    });
    expect(countInWindow).toHaveBeenCalledWith('k', 60);
  });

  it('falls back to the in-memory count when Redis fails, and says so', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const counter = new RemoteWindowCounter(
      { countInWindow: jest.fn().mockRejectedValue(new Error('down')) },
      new MemoryWindowCounter(),
    );

    await expect(counter.hit('k', 60)).resolves.toMatchObject({ count: 1 });
    await expect(counter.hit('k', 60)).resolves.toMatchObject({ count: 2 });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('createCatalogVerifyRateLimiter', () => {
  it('shares the count through Redis when the verifier can count', async () => {
    const countInWindow = jest
      .fn()
      .mockResolvedValue({ count: 31, retryAfterSeconds: 5 });
    const limiter = createCatalogVerifyRateLimiter({}, { countInWindow });

    await expect(limiter.consume(USER_A)).rejects.toBeInstanceOf(
      TooManyRequestsException,
    );
    expect(countInWindow).toHaveBeenCalledWith(
      `core:catalog-verify:${USER_A}`,
      60,
    );
  });

  it('counts in memory when the verifier cannot count (no REDIS_URL)', async () => {
    const limiter = createCatalogVerifyRateLimiter(
      { CATALOG_VERIFY_MAX_PER_MINUTE: '2' },
      {},
    );

    await limiter.consume(USER_A);
    await limiter.consume(USER_A);
    await expect(limiter.consume(USER_A)).rejects.toBeDefined();
  });
});

describe('readMaxPerMinute', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });
  afterEach(() => warn.mockRestore());

  it('uses a valid value', () => {
    expect(readMaxPerMinute({ CATALOG_VERIFY_MAX_PER_MINUTE: '12' })).toBe(12);
    expect(readMaxPerMinute({ CATALOG_VERIFY_MAX_PER_MINUTE: ' 5 ' })).toBe(5);
    expect(warn).not.toHaveBeenCalled();
  });

  it('uses 30 without a warning when the variable is absent', () => {
    expect(readMaxPerMinute({})).toBe(30);
    expect(readMaxPerMinute({ CATALOG_VERIFY_MAX_PER_MINUTE: '' })).toBe(30);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each(['abc', '0', '-3', '1.5', '10x', '1e2', 'NaN'])(
    'ignores the invalid value %p, uses 30 and warns',
    (value) => {
      expect(readMaxPerMinute({ CATALOG_VERIFY_MAX_PER_MINUTE: value })).toBe(
        30,
      );
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('CATALOG_VERIFY_MAX_PER_MINUTE');
    },
  );
});
