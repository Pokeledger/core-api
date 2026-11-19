import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { SessionLookup } from '../src/auth-guard';
import { ApiExceptionFilter } from '../src/common/http-exception.filter';
import { PrismaService } from '../src/prisma/prisma.service';
import { ProfilesModule } from '../src/profiles/profiles.module';
import { friendshipKey } from '../src/social/social-graph.service';

const describeDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;

describeDb('Shared binders over HTTP against PostgreSQL', () => {
  const owner = randomUUID();
  const viewer = randomUUID();
  const cardId = randomUUID();
  const friendship = friendshipKey(owner, viewer);
  const auth = { Authorization: 'Bearer profile-visit-db-test-token' };
  const originalDatabaseUrl = process.env.DATABASE_URL;
  let app: INestApplication<App>;
  let prisma: PrismaService;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const module = await Test.createTestingModule({ imports: [ProfilesModule] })
      .overrideProvider(SessionLookup)
      .useValue({
        find: () =>
          Promise.resolve({
            userId: viewer,
            username: 'Visitor',
            role: 'user',
          }),
      })
      .compile();
    prisma = module.get(PrismaService);
    app = module.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
  });

  afterAll(async () => {
    try {
      if (prisma) {
        await prisma.binder.deleteMany({
          where: { userId: { in: [owner, viewer] } },
        });
        await prisma.item.deleteMany({ where: { userId: owner } });
        await prisma.card.deleteMany({ where: { id: cardId } });
        await prisma.profile.deleteMany({
          where: { id: { in: [owner, viewer] } },
        });
      }
    } finally {
      await app?.close();
      if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = originalDatabaseUrl;
    }
  });

  it('scopes binder entries, hides stock and revokes a previously issued photo URL', async () => {
    await prisma.profile.createMany({
      data: [
        {
          id: owner,
          username: 'Collector',
          displayName: 'Collector',
          contactMessage: 'Private contact',
        },
        { id: viewer, username: 'Visitor', displayName: 'Visitor' },
      ],
    });
    await prisma.friendship.create({ data: friendship });
    await prisma.card.create({ data: { id: cardId, name: 'Pikachu' } });
    const item = await prisma.item.create({
      data: {
        userId: owner,
        cardId,
        finish: 'holo',
        quantity: 8,
        imageScanned: new Uint8Array([255, 216, 255]),
      },
    });
    const binder = await prisma.binder.create({
      data: {
        userId: owner,
        name: 'Favorites',
        color: '#123456',
        complete: false,
      },
    });
    const foreign = await prisma.binder.create({
      data: { userId: viewer, name: 'Foreign', complete: false },
    });
    const entry = await prisma.binderCard.create({
      data: { binderId: binder.id, itemId: item.id, cardId, position: 0 },
    });
    const api = request(app.getHttpServer());
    const profile = `/profiles/${owner}`;
    const list = `${profile}/binders`;
    const detail = `${list}/${binder.id}`;
    const photo = `${detail}/entries/${entry.id}/photo`;
    await api.get(profile).set(auth).expect(200, {
      id: owner,
      username: 'Collector',
      displayName: 'Collector',
      visibility: 'private',
      avatarUrl: null,
    });
    await api
      .get(list)
      .set(auth)
      .expect(200, {
        items: [
          {
            id: String(binder.id),
            name: 'Favorites',
            color: '#123456',
            cardCount: 1,
          },
        ],
        page: 1,
        pageSize: 20,
        total: 1,
      });
    await api.get(`${list}/${foreign.id}`).set(auth).expect(404);
    await api
      .get(detail)
      .set(auth)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          total: 1,
          id: String(binder.id),
          name: 'Favorites',
        });
        expect(
          Object.keys(body.items[0]).sort((a, b) => a.localeCompare(b)),
        ).toEqual(['card', 'finish', 'id', 'photoUrl', 'position']);
        expect(body.items[0]).toMatchObject({
          id: String(entry.id),
          position: 1,
          finish: 'holo',
          card: { id: cardId },
          photoUrl: photo.slice(1),
        });
      });
    await api
      .get(photo)
      .set(auth)
      .expect(200)
      .expect('Cache-Control', 'private, no-store');
    await prisma.friendship.delete({
      where: { userLowId_userHighId: friendship },
    });
    await api.get(`${list}?page=2`).set(auth).expect(404);
    await api.get(photo).set(auth).expect(404);
  });
});
