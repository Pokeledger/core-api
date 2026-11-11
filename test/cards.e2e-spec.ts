import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import {
  MOCK_TOKEN_USER_A,
  MOCK_TOKEN_USER_B,
  MOCK_USER_A_ID,
  MOCK_USER_B_ID,
} from '../src/auth-guard/mock-session.lookup';
import { PrismaService } from '../src/prisma/prisma.service';

const asA = { Authorization: `Bearer ${MOCK_TOKEN_USER_A}` };
const asB = { Authorization: `Bearer ${MOCK_TOKEN_USER_B}` };
const visibility = (userId: string) => [{ ownerId: null }, { ownerId: userId }];
const card = {
  id: 'swsh3-136',
  providerId: 'swsh3-136',
  ownerId: null,
  setId: 'swsh3',
  name: 'Eevee',
  collectionNumber: '136',
  pokedexNumbers: [133],
  rarity: 'Rare',
  supertype: 'Pokémon',
  types: ['Colorless'],
  subtypes: [],
  evolvesFrom: null,
  imageSmall: null,
  imageLarge: null,
  isSecret: false,
  hasNormal: true,
  hasHolo: true,
  hasReverse: null,
  status: 'active',
  updatedAt: '2026-11-04T10:00:00.000Z',
};

describe('Cards routes (e2e)', () => {
  let app: INestApplication<App>;
  const findMany = jest.fn();
  const findUnique = jest.fn();

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({ card: { findMany, findUnique } })
      .compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    findMany.mockReset().mockResolvedValue([{ id: 'swsh3-136' }]);
    findUnique.mockReset().mockResolvedValue(card);
  });

  it.each(['/catalog/cards', '/catalog/cards/swsh3-136'])(
    'serves %s, the official path, like the legacy /cards alias',
    async (path) => {
      await request(app.getHttpServer()).get(path).set(asA).expect(200);
      await request(app.getHttpServer()).get(path).expect(401);
      await request(app.getHttpServer())
        .get(`${path.replace('/catalog', '')}`)
        .set(asA)
        .expect(200);
    },
  );

  it('applies the same filters on /catalog/cards', async () => {
    await request(app.getHttpServer())
      .get('/catalog/cards')
      .set(asA)
      .query({ name: 'pika', pokedex: '25' })
      .expect(200);
    expect(findMany).toHaveBeenCalledWith({
      where: {
        AND: [
          { OR: visibility(MOCK_USER_A_ID) },
          {
            name: { contains: 'pika', mode: 'insensitive' },
            pokedexNumbers: { has: 25 },
          },
        ],
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      skip: 0,
      take: 20,
    });
    await request(app.getHttpServer())
      .get('/catalog/cards?name=')
      .set(asA)
      .expect(400);
  });

  it.each(['/cards', '/cards/swsh3-136'])(
    'requires a valid session for %s before querying',
    async (path) => {
      for (const authorization of [
        undefined,
        'Bearer not-a-known-token-0000',
        'Basic invalid',
      ]) {
        const req = request(app.getHttpServer()).get(path);
        if (authorization) req.set('Authorization', authorization);
        await req.expect(401).expect(({ body }) => {
          expect(body.code).toBe('UNAUTHORIZED');
        });
      }
      expect(findMany).not.toHaveBeenCalled();
      expect(findUnique).not.toHaveBeenCalled();
    },
  );

  it('lists cards using the session user, without opt-in', async () => {
    await request(app.getHttpServer())
      .get('/cards')
      .set(asA)
      .expect(200)
      .expect([{ id: 'swsh3-136' }]);
    await request(app.getHttpServer()).get('/cards').set(asB).expect(200);
    for (const [index, userId] of [MOCK_USER_A_ID, MOCK_USER_B_ID].entries()) {
      expect(findMany.mock.calls[index][0]).toEqual({
        where: { OR: visibility(userId) },
        select: { id: true },
        orderBy: { id: 'asc' },
        skip: 0,
        take: 20,
      });
    }
  });

  it('combines filters with session visibility', async () => {
    findMany.mockResolvedValue([
      { id: 'swsh3-136', types: ['Lightning'] },
      { id: 'other', types: ['Fire'] },
    ]);
    await request(app.getHttpServer())
      .get('/cards')
      .set(asA)
      .query({ name: 'PIKACHU', type: 'lightning' })
      .expect(200)
      .expect([{ id: 'swsh3-136' }]);
    expect(findMany).toHaveBeenCalledWith({
      where: {
        AND: [
          { OR: visibility(MOCK_USER_A_ID) },
          { name: { contains: 'PIKACHU', mode: 'insensitive' } },
        ],
      },
      select: { id: true, types: true },
      orderBy: { id: 'asc' },
    });
  });

  it('accepts the same card filters as the inventory', async () => {
    await request(app.getHttpServer())
      .get('/cards')
      .set(asA)
      .query({ number: '136', pokedex: '133', secret: 'false' })
      .expect(200);
    expect(findMany).toHaveBeenCalledWith({
      where: {
        AND: [
          { OR: visibility(MOCK_USER_A_ID) },
          {
            collectionNumber: { equals: '136', mode: 'insensitive' },
            pokedexNumbers: { has: 133 },
            OR: [{ isSecret: false }, { isSecret: null }],
          },
        ],
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      skip: 0,
      take: 20,
    });
  });

  it.each(['finish=holo', 'doublesOnly=true', 'name=', 'pokedex=0'])(
    'rejects the parameter %s without querying',
    async (query) => {
      await request(app.getHttpServer())
        .get(`/cards?${query}`)
        .set(asA)
        .expect(400);
      expect(findMany).not.toHaveBeenCalled();
    },
  );

  it.each(['unknown', 'userId'])(
    'rejects unsupported query parameter %s',
    async (parameter) => {
      await request(app.getHttpServer())
        .get('/cards')
        .set(asA)
        .query({ [parameter]: '1' })
        .expect(400);
      expect(findMany).not.toHaveBeenCalled();
    },
  );

  it.each([
    [{ page: '2' }, 20, 20],
    [{ pageSize: '10' }, 0, 10],
    [{ page: '3', pageSize: '10' }, 20, 10],
  ])('passes pagination %j to the database', async (query, skip, take) => {
    await request(app.getHttpServer())
      .get('/cards')
      .set(asA)
      .query(query)
      .expect(200);
    expect(findMany).toHaveBeenCalledWith({
      where: { OR: visibility(MOCK_USER_A_ID) },
      select: { id: true },
      orderBy: { id: 'asc' },
      skip,
      take,
    });
  });

  it.each(['page=0', 'page=1.5', 'pageSize=101', 'page=1&page=2'])(
    'rejects invalid pagination %s',
    async (query) => {
      await request(app.getHttpServer())
        .get(`/cards?${query}`)
        .set(asA)
        .expect(400);
      expect(findMany).not.toHaveBeenCalled();
    },
  );

  it('rejects repeated filter parameters', async () => {
    await request(app.getHttpServer())
      .get('/cards?name=one&name=two')
      .set(asA)
      .expect(400);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('looks up an opaque card ID with session visibility', async () => {
    await request(app.getHttpServer())
      .get('/cards/swsh3-136')
      .set(asA)
      .expect(200)
      .expect(card);
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 'swsh3-136', OR: visibility(MOCK_USER_A_ID) },
    });
  });

  it('returns 404 for absent cards or cards belonging to another user', async () => {
    findUnique.mockResolvedValue(null);
    await request(app.getHttpServer())
      .get('/cards/local-card')
      .set(asB)
      .expect(404)
      .expect(({ body }) => expect(body.code).toBe('NOT_FOUND'));
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 'local-card', OR: visibility(MOCK_USER_B_ID) },
    });
  });
});
