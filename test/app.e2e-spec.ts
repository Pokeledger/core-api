import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { AccountPurgeScheduler } from '../src/account-purge/account-purge.scheduler';
import { AccountPurgeService } from '../src/account-purge/account-purge.service';
import {
  CATALOG_QUEUE_EVENTS_TOKEN,
  CATALOG_QUEUE_TOKEN,
} from '../src/catalog/catalog-queue.service';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;
  const originalUrl = process.env.DATABASE_URL;

  beforeEach(async () => {
    process.env.DATABASE_URL = 'postgresql://localhost:5432/pokeledger';
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(CATALOG_QUEUE_TOKEN)
      .useValue(null)
      .overrideProvider(CATALOG_QUEUE_EVENTS_TOKEN)
      .useValue(null)
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect('Hello World!');
  });

  it('/health/live (GET)', () => {
    return request(app.getHttpServer())
      .get('/health/live')
      .expect(200)
      .expect({ status: 'ok' });
  });

  // test/setup-e2e.ts coupe le cron de purge : sinon il appellerait chaque minute le Prisma simulé.
  it('keeps the account purge cron off during e2e tests', async () => {
    expect(process.env.ACCOUNT_PURGE_ENABLED).toBe('false');
    const purgePending = jest.spyOn(
      app.get(AccountPurgeService),
      'purgePending',
    );
    await app.get(AccountPurgeScheduler).purgeDeletedAccounts();
    expect(purgePending).not.toHaveBeenCalled();
  });

  afterEach(async () => {
    await app.close();
    if (originalUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalUrl;
    }
  });
});
