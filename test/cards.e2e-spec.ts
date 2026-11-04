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

  it('returns all cards without query parameters', async () => {
    const cards = Array.from({ length: 25 }, (_, index) => ({
      id: `card-${index}`,
    }));
    findMany.mockResolvedValue(cards);
    await request(app.getHttpServer()).get('/cards').expect(200).expect(cards);
    expect(findMany).toHaveBeenCalledWith({
      where: {},
      select: { id: true },
      orderBy: { id: 'asc' },
    });
  });

  it('passes combined filters to the database query', async () => {
    findMany.mockResolvedValue([
      { id: 'swsh3-136', types: ['Lightning'] },
      { id: 'other', types: ['Fire'] },
    ]);
    await request(app.getHttpServer())
      .get('/cards')
      .query({ name: 'PIKACHU', type: 'lightning' })
      .expect(200)
      .expect([{ id: 'swsh3-136' }]);
    expect(findMany).toHaveBeenCalledWith({
      where: { name: { equals: 'PIKACHU', mode: 'insensitive' } },
      select: { id: true, types: true },
      orderBy: { id: 'asc' },
    });
  });

  it.each(['page', 'pageSize', 'unknown'])(
    'rejects unsupported query parameter %s',
    async (parameter) => {
      await request(app.getHttpServer())
        .get('/cards')
        .query({ [parameter]: '1' })
        .expect(400);
      expect(findMany).not.toHaveBeenCalled();
    },
  );

  it('rejects repeated filter parameters', async () => {
    await request(app.getHttpServer())
      .get('/cards?name=one&name=two')
      .expect(400);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('is disabled without explicit opt-in', async () => {
    delete process.env.ENABLE_UNPROTECTED_CARDS_ROUTE;
    await request(app.getHttpServer()).get('/cards').expect(404);
    await request(app.getHttpServer()).get('/cards?unknown=1').expect(404);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('is disabled outside development even with opt-in', async () => {
    process.env.NODE_ENV = 'production';
    await request(app.getHttpServer()).get('/cards').expect(404);
    expect(findMany).not.toHaveBeenCalled();
  });
});
