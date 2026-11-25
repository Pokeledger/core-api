import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { createHash } from 'node:crypto';
import { AdminSessionController } from '../src/catalog/catalog-sync.controller';
import { SessionAuthGuard, AdminRoleGuard } from '../src/auth/session-auth.guard';
import { PrismaService } from '../src/prisma/prisma.service';

describe('GET /admin/session (RM-ACC-15, P2A26E1-206)', () => {
  let app: INestApplication;
  const query = jest.fn();
  beforeEach(async () => {
    query.mockReset();
    const module = await Test.createTestingModule({
      controllers: [AdminSessionController],
      providers: [SessionAuthGuard, AdminRoleGuard, { provide: PrismaService, useValue: { $queryRaw: query } }],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterEach(async () => { await app.close(); });
  it('refuses requests without a bearer session', async () => {
    await request(app.getHttpServer()).get('/admin/session').expect(401);
    expect(query).not.toHaveBeenCalled();
  });
  it('refuses missing, revoked or expired sessions', async () => {
    query.mockResolvedValue([]);
    await request(app.getHttpServer()).get('/admin/session').set('Authorization', 'Bearer example-token').expect(401);
    const sql = query.mock.calls[0][0];
    expect(sql.text).toContain('expires_at > now()');
    expect(sql.values).toContain(createHash('sha256').update('example-token').digest('hex'));
    expect(sql.values).not.toContain('example-token');
  });
  it('refuses the user role', async () => {
    query.mockResolvedValue([{ user_id: 'user-1', role: 'user' }]);
    await request(app.getHttpServer()).get('/admin/session').set('Authorization', 'Bearer example-token').expect(403);
  });
  it('returns admin identity without a token and revalidates on every call', async () => {
    query.mockResolvedValueOnce([{ user_id: 'admin-1', role: 'admin' }]).mockResolvedValueOnce([]);
    await request(app.getHttpServer()).get('/admin/session').set('Authorization', 'Bearer example-token').expect('Cache-Control', 'no-store').expect(200, { userId: 'admin-1', role: 'admin' });
    await request(app.getHttpServer()).get('/admin/session').set('Authorization', 'Bearer example-token').expect(401);
    expect(query).toHaveBeenCalledTimes(2);
  });
});
