import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { SessionLookup } from '../src/auth-guard';
import { ApiExceptionFilter } from '../src/common/http-exception.filter';
import { PrismaService } from '../src/prisma/prisma.service';
import { ProfilesModule } from '../src/profiles/profiles.module';

describe('Profile visitor routes', () => {
  const profileId = randomUUID();
  const visitorId = randomUUID();
  const path = `/profiles/${profileId}`;
  const auth = 'Bearer profile-visitor-test-token';
  const profile = {
    id: profileId,
    username: 'Collector',
    displayName: 'Collector',
    visibility: 'public',
    avatarId: null,
  };
  const db = {
    profile: {
      findUnique: jest.fn(),
      createMany: jest.fn(),
      updateMany: jest.fn(),
    },
    friendship: { findUnique: jest.fn() },
    binder: { findMany: jest.fn(), count: jest.fn(), findFirst: jest.fn() },
    binderCard: { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    $transaction: (run: (tx: unknown) => unknown) => run(db),
    $executeRaw: jest.fn(),
  };
  let app: INestApplication<App>;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [ProfilesModule] })
      .overrideProvider(PrismaService)
      .useValue(db)
      .overrideProvider(SessionLookup)
      .useValue({
        find: () =>
          Promise.resolve({
            userId: visitorId,
            username: 'Visitor',
            role: 'user',
          }),
      })
      .compile();
    app = module.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
  });

  beforeEach(() => {
    jest.resetAllMocks();
    db.profile.findUnique.mockResolvedValue(profile);
  });

  afterAll(async () => app?.close());

  it('requires authentication and projects only the public profile', async () => {
    await request(app.getHttpServer()).get(path).expect(401);
    await request(app.getHttpServer())
      .get(path)
      .set('Authorization', auth)
      .expect(200, {
        id: profileId,
        username: 'Collector',
        displayName: 'Collector',
        visibility: 'public',
        avatarUrl: null,
      });
    expect(db.profile.findUnique).toHaveBeenCalledWith({
      where: { id: profileId },
      select: {
        id: true,
        username: true,
        displayName: true,
        visibility: true,
        avatarId: true,
      },
    });
  });

  it('checks visibility again on the next page and on the photo URL', async () => {
    db.binder.findMany.mockResolvedValue([]);
    db.binder.count.mockResolvedValue(0);
    await request(app.getHttpServer())
      .get(`${path}/binders?page=1&pageSize=1`)
      .set('Authorization', auth)
      .expect(200, { page: 1, pageSize: 1, total: 0, items: [] });

    db.profile.findUnique.mockResolvedValue({
      ...profile,
      visibility: 'private',
    });
    db.friendship.findUnique.mockResolvedValue(null);
    const page = await request(app.getHttpServer())
      .get(`${path}/binders?page=2&pageSize=1`)
      .set('Authorization', auth)
      .expect(404);
    expect(page.body).toMatchObject({ code: 'PROFILE_NOT_FOUND' });
    await request(app.getHttpServer())
      .get(`${path}/binders/3/entries/4/photo`)
      .set('Authorization', auth)
      .expect(404);
    expect(db.binder.findMany).toHaveBeenCalledTimes(1);
    expect(db.binderCard.findFirst).not.toHaveBeenCalled();
  });

  it('allows private visits while a friendship exists and revokes pages and photos when it ends', async () => {
    db.profile.findUnique.mockResolvedValue({
      ...profile,
      visibility: 'private',
    });
    db.friendship.findUnique.mockResolvedValue({ userLowId: profileId });
    db.binder.findMany.mockResolvedValue([
      { id: 3, name: 'Favorites', color: '#123456', _count: { cards: 1 } },
    ]);
    db.binder.count.mockResolvedValue(1);
    db.binderCard.findFirst.mockResolvedValue({
      item: { imageScanned: new Uint8Array([255, 216, 255]) },
    });
    const api = request(app.getHttpServer());
    await api.get(path).set('Authorization', auth).expect(200);
    await api
      .get(`${path}/binders?page=1&pageSize=1`)
      .set('Authorization', auth)
      .expect(200, {
        items: [{ id: '3', name: 'Favorites', color: '#123456', cardCount: 1 }],
        page: 1,
        pageSize: 1,
        total: 1,
      });
    const photo = `${path}/binders/3/entries/4/photo?v=1763553600000`;
    await api.get(photo).expect(401);
    await api
      .get(photo)
      .set('Authorization', auth)
      .expect('Cache-Control', 'private, no-store')
      .expect('Content-Type', /image\/jpeg/)
      .expect(200);

    db.binderCard.findFirst.mockResolvedValue({ item: { imageScanned: null } });
    const removed = await api.get(photo).set('Authorization', auth).expect(404);
    expect(removed.body).toMatchObject({ code: 'PHOTO_NOT_FOUND' });
    db.friendship.findUnique.mockResolvedValue(null);
    for (const resource of [
      path,
      `${path}/binders?page=2&pageSize=1`,
      `${path}/binders/3`,
      photo,
    ]) {
      const response = await api
        .get(resource)
        .set('Authorization', auth)
        .expect(404);
      expect(response.body).toMatchObject({ code: 'PROFILE_NOT_FOUND' });
    }
  });

  it('rejects invalid pagination and binder identifiers', async () => {
    const api = request(app.getHttpServer());
    await api
      .get(`${path}/binders?page=0`)
      .set('Authorization', auth)
      .expect(400);
    await api
      .get(`${path}/binders/2147483648`)
      .set('Authorization', auth)
      .expect(400);
    expect(db.binder.findFirst).not.toHaveBeenCalled();
  });

  it('looks for the binder under the requested profile', async () => {
    db.binder.findFirst.mockResolvedValue(null);
    const response = await request(app.getHttpServer())
      .get(`${path}/binders/3`)
      .set('Authorization', auth)
      .expect(404);
    expect(response.body).toMatchObject({ code: 'BINDER_NOT_FOUND' });
    expect(db.binder.findFirst).toHaveBeenCalledWith({
      where: { id: 3, userId: profileId },
      select: { id: true, name: true },
    });
  });

  it('serves a photo only through its matching profile and binder entry', async () => {
    db.binderCard.findFirst.mockResolvedValue({
      item: { imageScanned: new Uint8Array([255, 216, 255]) },
    });
    await request(app.getHttpServer())
      .get(`${path}/binders/3/entries/4/photo`)
      .set('Authorization', auth)
      .expect(200)
      .expect('Content-Type', 'image/jpeg')
      .expect('Cache-Control', 'private, no-store');
    expect(db.binderCard.findFirst).toHaveBeenCalledWith({
      where: {
        id: 4,
        binder: { id: 3, userId: profileId },
        item: { userId: profileId },
      },
      select: { item: { select: { imageScanned: true } } },
    });
  });
});
