import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import {
  AdminRoleGuard,
  SessionAuthGuard,
} from '../src/auth/session-auth.guard';
import {
  CatalogSyncController,
  CatalogVerifyController,
} from '../src/catalog/catalog-sync.controller';
import { CatalogQueueService } from '../src/catalog/catalog-queue.service';

describe('Catalog sync routes (e2e)', () => {
  let app: INestApplication<App>;
  const enqueueSync = jest.fn();
  const getSyncRun = jest.fn();
  const verify = jest.fn();

  beforeEach(async () => {
    jest.clearAllMocks();
    const builder = Test.createTestingModule({
      controllers: [CatalogSyncController, CatalogVerifyController],
      providers: [
        {
          provide: CatalogQueueService,
          useValue: { enqueueSync, getSyncRun, verify },
        },
      ],
    })
      .overrideGuard(SessionAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(AdminRoleGuard)
      .useValue({ canActivate: () => true });
    const module = await builder.compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
  });

  it('accepts a sync mode and returns the durable run ID', async () => {
    enqueueSync.mockResolvedValue({ runId: 'run-123' });
    await request(app.getHttpServer())
      .post('/admin/catalog/sync')
      .send({ mode: 'full' })
      .expect(202, { runId: 'run-123' });
    expect(enqueueSync).toHaveBeenCalledWith('full');
  });

  it('rejects invalid sync modes', async () => {
    await request(app.getHttpServer())
      .post('/admin/catalog/sync')
      .send({ mode: 'unknown' })
      .expect(400);
    expect(enqueueSync).not.toHaveBeenCalled();
  });

  it('publishes ID-based and criteria-based verification requests', async () => {
    verify.mockResolvedValue({ status: 'found', id: 'base1-1' });
    await request(app.getHttpServer())
      .post('/catalog/verify')
      .send({ type: 'card', id: 'base1-1' })
      .expect(201, { status: 'found', id: 'base1-1' });
    expect(verify).toHaveBeenCalledWith({ type: 'card', id: 'base1-1' });

    await request(app.getHttpServer())
      .post('/catalog/verify')
      .send({
        type: 'card',
        criteria: { setId: 'base1', name: 'Alakazam', number: '1' },
      })
      .expect(201, { status: 'found', id: 'base1-1' });
    expect(verify).toHaveBeenLastCalledWith({
      type: 'card',
      criteria: { setId: 'base1', name: 'Alakazam', number: '1' },
    });
  });

  it('rejects malformed verify targets', async () => {
    await request(app.getHttpServer())
      .post('/catalog/verify')
      .send({ type: 'card', criteria: { setId: 'base1', name: 'Alakazam' } })
      .expect(400);
    expect(verify).not.toHaveBeenCalled();
  });

  it('returns the database-backed sync run status', async () => {
    const run = { id: 'run-123', status: 'completed' };
    getSyncRun.mockResolvedValue(run);
    await request(app.getHttpServer())
      .get('/admin/catalog/sync/run-123')
      .expect(200, run);
    expect(getSyncRun).toHaveBeenCalledWith('run-123');
  });

  it('returns 404 for an unknown sync run', async () => {
    getSyncRun.mockResolvedValue(null);
    await request(app.getHttpServer())
      .get('/admin/catalog/sync/missing')
      .expect(404);
  });
});
