import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import {
  CatalogVerifier,
  StubCatalogVerifier,
} from '../src/collection/catalog-verifier';
import { MOCK_TOKEN_USER_A } from '../src/auth-guard/mock-session.lookup';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  CATALOG_QUEUE_EVENTS_TOKEN,
  CATALOG_QUEUE_TOKEN,
} from '../src/catalog/catalog-queue.service';

const asA = { Authorization: `Bearer ${MOCK_TOKEN_USER_A}` };

describe('GET /pokemon over HTTP (e2e, mocked Prisma)', () => {
  let app: INestApplication<App>;
  const prisma = { $queryRaw: jest.fn() };

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(CatalogVerifier)
      .useClass(StubCatalogVerifier)
      .overrideProvider(CATALOG_QUEUE_TOKEN)
      .useValue(null)
      .overrideProvider(CATALOG_QUEUE_EVENTS_TOKEN)
      .useValue(null)
      .compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    prisma.$queryRaw.mockReset();
    prisma.$queryRaw.mockResolvedValue([{ n: 1 }, { n: 25 }, { n: 133 }]);
  });

  it('answers 401 without a token', async () => {
    const response = await request(app.getHttpServer()).get('/pokemon');

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('answers { items: [{ nationalPokedexNumber, name }] } sorted by number, without pagination', async () => {
    const response = await request(app.getHttpServer())
      .get('/pokemon')
      .set(asA);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      items: [
        { nationalPokedexNumber: 1, name: 'Bulbasaur' },
        { nationalPokedexNumber: 25, name: 'Pikachu' },
        { nationalPokedexNumber: 133, name: 'Eevee' },
      ],
    });
  });

  it('combines the name and the exact number', async () => {
    prisma.$queryRaw.mockResolvedValue([{ n: 133 }]);

    const match = await request(app.getHttpServer())
      .get('/pokemon?name=eev&nationalPokedexNumber=133')
      .set(asA);
    const noMatch = await request(app.getHttpServer())
      .get('/pokemon?name=pika&nationalPokedexNumber=133')
      .set(asA);

    expect(match.body).toEqual({
      items: [{ nationalPokedexNumber: 133, name: 'Eevee' }],
    });
    expect(noMatch.status).toBe(200);
    expect(noMatch.body).toEqual({ items: [] });
  });

  it.each([
    '/pokemon?name=',
    '/pokemon?name=a&name=b',
    '/pokemon?nationalPokedexNumber=0',
    '/pokemon?nationalPokedexNumber=abc',
    '/pokemon?nationalPokedexNumber=1&nationalPokedexNumber=2',
    '/pokemon?page=1',
  ])('answers 400 VALIDATION_FAILED to %s', async (path) => {
    const response = await request(app.getHttpServer()).get(path).set(asA);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
});
