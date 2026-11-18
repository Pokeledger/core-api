import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types';
import { SessionLookup } from '../src/auth-guard';
import { hashToken } from '../src/auth-guard/token';
import { ApiExceptionFilter } from '../src/common/http-exception.filter';
import { PrismaService } from '../src/prisma/prisma.service';
import { ProfilesModule } from '../src/profiles/profiles.module';

const describeDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const account = { userId: randomUUID(), username: 'Trainer_One', role: 'user' };
const visitor = { userId: randomUUID(), username: 'Trainer_Two', role: 'user' };
const ownerAuth = 'Bearer profile-owner-test-token';
const visitorAuth = 'Bearer profile-visitor-test-token';
const sessions = new Map([
  [hashToken('profile-owner-test-token'), account],
  [hashToken('profile-visitor-test-token'), visitor],
]);

describeDb('Profile HTTP contract with PostgreSQL', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const module = await Test.createTestingModule({ imports: [ProfilesModule] })
      .overrideProvider(SessionLookup)
      .useValue({
        find: (hash: string) => Promise.resolve(sessions.get(hash) ?? null),
      })
      .compile();
    prisma = module.get(PrismaService);
    app = module.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
  });

  afterEach(async () => {
    await prisma?.profile.deleteMany({
      where: { id: { in: [account.userId, visitor.userId] } },
    });
  });

  afterAll(async () => {
    await app?.close();
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
  });

  it('creates a private default profile and persists validated edits for the connected account', async () => {
    const api = request(app.getHttpServer());
    await api.get('/profiles/me').expect(401);
    const initial = {
      id: account.userId,
      username: account.username,
      displayName: account.username,
      visibility: 'private',
      contactMessage: null,
      avatarUrl: null,
      revision: 0,
    };
    await api
      .get('/profiles/me')
      .set('Authorization', ownerAuth)
      .expect(200, initial);
    const displayName = '🎴'.repeat(20);
    const saved = {
      ...initial,
      displayName,
      contactMessage: 'Échange accepté',
      revision: 1,
    };
    await api
      .patch('/profiles/me')
      .set('Authorization', ownerAuth)
      .send({
        expectedRevision: 0,
        displayName: ` ${displayName} `,
        contactMessage: ' Échange accepté ',
      })
      .expect(200, saved);
    await api
      .patch('/profiles/me')
      .set('Authorization', ownerAuth)
      .send({
        expectedRevision: 1,
        displayName: displayName + 'x',
        contactMessage: null,
      })
      .expect(400);
    await api
      .patch('/profiles/me')
      .set('Authorization', ownerAuth)
      .send({ expectedRevision: 1, username: 'Other', visibility: 'public' })
      .expect(400);
    await api
      .get('/profiles/me')
      .set('Authorization', ownerAuth)
      .expect(200, saved);
    await api
      .get('/profiles/me')
      .set('Authorization', visitorAuth)
      .expect(200, {
        ...initial,
        id: visitor.userId,
        username: visitor.username,
        displayName: visitor.username,
      });
    await api
      .patch('/profiles/me')
      .set('Authorization', ownerAuth)
      .send({ expectedRevision: 1, visibility: 'public', contactMessage: null })
      .expect(200, {
        ...saved,
        visibility: 'public',
        contactMessage: null,
        revision: 2,
      });
  });

  it('accepts only one update for a revision', async () => {
    const api = request(app.getHttpServer());
    const results = await Promise.all(
      ['First', 'Second'].map((displayName) =>
        api
          .patch('/profiles/me')
          .set('Authorization', ownerAuth)
          .send({ expectedRevision: 0, displayName }),
      ),
    );
    expect(
      results.map((result) => result.status).sort((a, b) => a - b),
    ).toEqual([200, 409]);
    expect(results.find((result) => result.status === 409)?.body).toMatchObject(
      { code: 'REVISION_CONFLICT' },
    );
    await api
      .get('/profiles/me')
      .set('Authorization', ownerAuth)
      .expect(200, results.find((result) => result.status === 200)?.body);
  });

  it('validates JPEG content and invalidates old URLs on replacement and removal', async () => {
    const api = request(app.getHttpServer());
    const photo = await sharp({
      create: { width: 16, height: 16, channels: 3, background: '#ff0000' },
    })
      .jpeg()
      .toBuffer();
    const upload = (bytes: Buffer, revision: number) =>
      api
        .put('/profiles/me/avatar')
        .set('Authorization', ownerAuth)
        .field('expectedRevision', String(revision))
        .attach('photo', bytes, {
          filename: 'avatar.jpg',
          contentType: 'image/jpeg',
        });
    const invalid = await upload(Buffer.from([255, 216, 255]), 0).expect(400);
    expect(invalid.body.errors).toEqual([
      { field: 'photo', code: 'INVALID_IMAGE' },
    ]);
    const added = await upload(photo, 0).expect(200);
    const firstUrl = `/${String(added.body.avatarUrl)}`;
    expect(added.body).toMatchObject({
      revision: 1,
      username: account.username,
    });
    await api.get(firstUrl).expect(401);
    await api
      .get(firstUrl)
      .set('Authorization', visitorAuth)
      .expect(200)
      .expect('Content-Type', /image\/jpeg/)
      .expect('Cache-Control', 'private, no-store');
    await upload(photo, 0).expect(409);
    const replaced = await upload(photo, 1).expect(200);
    const newUrl = `/${String(replaced.body.avatarUrl)}`;
    expect(newUrl).not.toBe(firstUrl);
    await api.get(firstUrl).set('Authorization', visitorAuth).expect(404);
    await api
      .delete('/profiles/me/avatar?expectedRevision=1')
      .set('Authorization', ownerAuth)
      .expect(409);
    const removed = await api
      .delete('/profiles/me/avatar?expectedRevision=2')
      .set('Authorization', ownerAuth)
      .expect(200);
    expect(removed.body).toMatchObject({ avatarUrl: null, revision: 3 });
    await api.get(newUrl).set('Authorization', visitorAuth).expect(404);
    const stored = await prisma.profile.findUniqueOrThrow({
      where: { id: account.userId },
    });
    expect(stored.avatarBytes).toBeNull();
  });
  it('follows the Auth username without touching the display name or revision', async () => {
    const api = request(app.getHttpServer());
    await api.get('/profiles/me').set('Authorization', ownerAuth).expect(200);
    await api
      .patch('/profiles/me')
      .set('Authorization', ownerAuth)
      .send({ expectedRevision: 0, displayName: 'Ash' })
      .expect(200);
    const original = account.username;
    account.username = 'Trainer_Renamed';
    try {
      await api
        .get('/profiles/me')
        .set('Authorization', ownerAuth)
        .expect(200)
        .expect(({ body }) =>
          expect(body).toMatchObject({
            username: 'Trainer_Renamed',
            displayName: 'Ash',
            revision: 1,
          }),
        );
    } finally {
      account.username = original;
    }
  });

  it('accepts a progressive JPEG and answers 413 above 5 MiB', async () => {
    const api = request(app.getHttpServer());
    const progressive = await sharp({
      create: { width: 32, height: 32, channels: 3, background: '#00ff00' },
    })
      .jpeg({ progressive: true })
      .toBuffer();
    const upload = (bytes: Buffer) =>
      api
        .put('/profiles/me/avatar')
        .set('Authorization', ownerAuth)
        .field('expectedRevision', '0')
        .attach('photo', bytes, {
          filename: 'avatar.jpg',
          contentType: 'image/jpeg',
        });
    await upload(progressive).expect(200);
    const tooBig = Buffer.alloc(5 * 1024 * 1024 + 2, 1);
    await upload(tooBig).expect(413);
    await upload(Buffer.alloc(8 * 1024 * 1024, 1)).expect(413);
  });
});
