import { Injectable, Logger } from '@nestjs/common';
import { catalogVerifyLimitExceeded } from '../common/api-errors';

export const DEFAULT_MAX_PER_MINUTE = 30;
export const WINDOW_SECONDS = 60;
const ENV_NAME = 'CATALOG_VERIFY_MAX_PER_MINUTE';
const KEY_PREFIX = 'core:catalog-verify:';
// Au-dela de ce nombre de comptes suivis, on oublie ceux dont la fenetre est finie.
const SWEEP_THRESHOLD = 1000;

const logger = new Logger('CatalogVerifyRateLimiter');

export interface WindowHit {
  count: number;
  retryAfterSeconds: number;
}

// PORT : compte les appels d'une cle dans une fenetre fixe qui demarre au premier appel.
export interface WindowCounter {
  hit(key: string, windowSeconds: number): Promise<WindowHit>;
}

// Compteur en memoire : une seule instance de Core (developpement, tests).
export class MemoryWindowCounter implements WindowCounter {
  private readonly windows = new Map<
    string,
    { count: number; endsAt: number }
  >();

  constructor(private readonly now: () => number = Date.now) {}

  get size(): number {
    return this.windows.size;
  }

  hit(key: string, windowSeconds: number): Promise<WindowHit> {
    const now = this.now();
    this.sweep(now);
    const current = this.windows.get(key);
    const window =
      current && current.endsAt > now
        ? { count: current.count + 1, endsAt: current.endsAt }
        : { count: 1, endsAt: now + windowSeconds * 1000 };
    this.windows.set(key, window);
    return Promise.resolve({
      count: window.count,
      retryAfterSeconds: Math.ceil((window.endsAt - now) / 1000),
    });
  }

  private sweep(now: number): void {
    if (this.windows.size < SWEEP_THRESHOLD) return;
    for (const [key, { endsAt }] of this.windows) {
      if (endsAt <= now) this.windows.delete(key);
    }
  }
}

// Ce que sait faire le client Redis deja ouvert pour les verifications.
export interface RedisWindowClient {
  countInWindow(key: string, windowSeconds: number): Promise<WindowHit>;
}

// Compteur partage entre instances de Core, via le Redis deja utilise pour les jobs.
// Si Redis ne repond pas, cette instance compte en memoire : la limite reste appliquee.
export class RemoteWindowCounter implements WindowCounter {
  constructor(
    private readonly redis: RedisWindowClient,
    private readonly fallback: WindowCounter,
  ) {}

  async hit(key: string, windowSeconds: number): Promise<WindowHit> {
    try {
      return await this.redis.countInWindow(key, windowSeconds);
    } catch {
      logger.warn(
        'Redis counter unavailable: counting verifications in memory on this instance.',
      );
      return this.fallback.hit(key, windowSeconds);
    }
  }
}

// Reglage entier strictement positif ; sinon on garde le defaut et on le dit.
export function readMaxPerMinute(
  env: Readonly<Record<string, string | undefined>>,
): number {
  const raw = env[ENV_NAME]?.trim();
  if (!raw) return DEFAULT_MAX_PER_MINUTE;
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (Number.isSafeInteger(value) && value > 0) return value;
  logger.warn(
    `${ENV_NAME} must be a whole number above 0 (got "${raw}"): using ${DEFAULT_MAX_PER_MINUTE}.`,
  );
  return DEFAULT_MAX_PER_MINUTE;
}

// Limite par compte des verifications envoyees a catalog-sync (P2A26E1-210).
// A appeler JUSTE AVANT chaque appel au verificateur, jamais pour une carte deja en base.
@Injectable()
export class CatalogVerifyRateLimiter {
  constructor(
    private readonly counter: WindowCounter,
    private readonly maxPerMinute: number,
  ) {}

  async consume(userId: string): Promise<void> {
    const { count, retryAfterSeconds } = await this.counter.hit(
      `${KEY_PREFIX}${userId}`,
      WINDOW_SECONDS,
    );
    if (count > this.maxPerMinute) {
      throw catalogVerifyLimitExceeded(retryAfterSeconds);
    }
  }
}

function canCountInRedis(verifier: object): verifier is RedisWindowClient {
  return (
    typeof (verifier as Partial<RedisWindowClient>).countInWindow === 'function'
  );
}

// Redis si le verificateur en vient (REDIS_URL defini), sinon memoire.
export function createCatalogVerifyRateLimiter(
  env: Readonly<Record<string, string | undefined>>,
  verifier: object,
): CatalogVerifyRateLimiter {
  const memory = new MemoryWindowCounter();
  const counter = canCountInRedis(verifier)
    ? new RemoteWindowCounter(verifier, memory)
    : memory;
  return new CatalogVerifyRateLimiter(counter, readMaxPerMinute(env));
}
