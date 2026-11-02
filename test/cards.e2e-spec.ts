import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Temporary cards route (e2e)', () => {
  let app: INestApplication<App>;
  const originalNodeEnv = process.env.NODE_ENV;
  const originalFlag = process.env.ENABLE_UNPROTECTED_CARDS_ROUTE;
  const findMany = jest.fn();

  beforeEach(async () => {
    process.env.NODE_ENV = 'development';
    process.env.ENABLE_UNPROTECTED_CARDS_ROUTE = 'true';
    findMany.mockReset().mockResolvedValue([{ id: 'swsh3-136' }]);
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({ card: { findMany } })
      .compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalFlag === undefined)
      delete process.env.ENABLE_UNPROTECTED_CARDS_ROUTE;
    else process.env.ENABLE_UNPROTECTED_CARDS_ROUTE = originalFlag;
  });

  it('passes pagination headers to the service', async () => {
    await request(app.getHttpServer())
      .get('/cards')
      .set('X-Page', '2')
      .set('X-Page-Size', '50')
      .expect(200)
      .expect([{ id: 'swsh3-136' }]);
    expect(findMany).toHaveBeenCalledWith({
      orderBy: { id: 'asc' },
      take: 50,
      skip: 50,
    });
  });

  it('uses the default pagination when headers are absent', async () => {
    await request(app.getHttpServer()).get('/cards').expect(200);
    expect(findMany).toHaveBeenCalledWith({
      orderBy: { id: 'asc' },
      take: 20,
      skip: 0,
    });
  });

  it.each([
    ['X-Page', '0'],
    ['X-Page-Size', '101'],
    ['X-Page-Size', '1.5'],
  ])('rejects invalid %s: %s', async (header, value) => {
    await request(app.getHttpServer())
      .get('/cards')
      .set(header, value)
      .expect(400);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('is disabled without explicit opt-in', async () => {
    delete process.env.ENABLE_UNPROTECTED_CARDS_ROUTE;
    await request(app.getHttpServer()).get('/cards').expect(404);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('is disabled outside development even with opt-in', async () => {
    process.env.NODE_ENV = 'production';
    await request(app.getHttpServer()).get('/cards').expect(404);
    expect(findMany).not.toHaveBeenCalled();
  });
});
