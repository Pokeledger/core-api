import { Logger } from '@nestjs/common';
import { BullmqVerifyClient } from './bullmq-verify-client';
import { CatalogVerifier, StubCatalogVerifier } from './catalog-verifier';
import { QueueCatalogVerifier } from './queue-catalog-verifier';

const logger = new Logger('CatalogVerifier');

function assertRedisUrl(value: string): void {
  let protocol: string;
  try {
    protocol = new URL(value).protocol;
  } catch {
    throw new Error('REDIS_URL must be a valid redis:// or rediss:// URL');
  }
  if (protocol !== 'redis:' && protocol !== 'rediss:') {
    throw new Error('REDIS_URL must be a valid redis:// or rediss:// URL');
  }
}

// Choisit le verificateur au demarrage. Sans REDIS_URL : doublure en
// developpement, refus de demarrer en production (jamais de repli silencieux).
export function createCatalogVerifier(
  env: Readonly<Record<string, string | undefined>>,
): CatalogVerifier {
  const redisUrl = env.REDIS_URL;
  if (redisUrl) {
    assertRedisUrl(redisUrl);
    return new QueueCatalogVerifier(new BullmqVerifyClient(redisUrl));
  }
  if (env.NODE_ENV === 'production') {
    throw new Error('REDIS_URL is required in production');
  }
  logger.warn(
    'REDIS_URL is not set: catalog verification is a stub that answers "absent".',
  );
  return new StubCatalogVerifier();
}
