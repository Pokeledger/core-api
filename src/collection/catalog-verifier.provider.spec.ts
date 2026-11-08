import { Logger } from '@nestjs/common';
import { StubCatalogVerifier } from './catalog-verifier';
import { createCatalogVerifier } from './catalog-verifier.provider';
import { QueueCatalogVerifier } from './queue-catalog-verifier';

describe('createCatalogVerifier', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('uses the Redis verifier when REDIS_URL is set', () => {
    const verifier = createCatalogVerifier({
      REDIS_URL: 'redis://localhost:6379',
      NODE_ENV: 'production',
    });

    expect(verifier).toBeInstanceOf(QueueCatalogVerifier);
  });

  it('falls back to the stub outside production when REDIS_URL is missing', () => {
    expect(createCatalogVerifier({ NODE_ENV: 'development' })).toBeInstanceOf(
      StubCatalogVerifier,
    );
    expect(createCatalogVerifier({})).toBeInstanceOf(StubCatalogVerifier);
  });

  it('refuses to start in production without REDIS_URL', () => {
    expect(() => createCatalogVerifier({ NODE_ENV: 'production' })).toThrow(
      /REDIS_URL/,
    );
  });

  it.each(['not a url', 'http://localhost:6379'])(
    'rejects the invalid REDIS_URL %p',
    (url) => {
      expect(() => createCatalogVerifier({ REDIS_URL: url })).toThrow(
        /REDIS_URL/,
      );
    },
  );
});
