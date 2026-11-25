import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { SessionLookup } from '../src/auth-guard';
import { hashToken } from '../src/auth-guard/token';
import { ApiExceptionFilter } from '../src/common/http-exception.filter';
import { PrismaService } from '../src/prisma/prisma.service';
import { ProfilesModule } from '../src/profiles/profiles.module';

// P2A26E1-200 : préférences d'affichage du compte, avec une vraie base PostgreSQL.
const describeDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const accountA = { userId: randomUUID(), username: 'Pref_Owner', role: 'user' };
const accountB = { userId: randomUUID(), username: 'Pref_Other', role: 'user' };
// Deux appareils du même compte = deux sessions distinctes du même user_id.
const phoneA = 'Bearer preferences-phone-a';
const tabletA = 'Bearer preferences-tablet-a';
const phoneB = 'Bearer preferences-phone-b';
const sessions = new Map([
  [hashToken('preferences-phone-a'), accountA],
  [hashToken('preferences-tablet-a'), accountA],
  [hashToken('preferences-phone-b'), accountB],
]);
const defaults = { theme: 'eevee', darkMode: 'system', language: 'system' };

describeDb('Account preferences HTTP contract with PostgreSQL', () => {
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
    const ids = [accountA.userId, accountB.userId];
    await prisma?.accountPreference.deleteMany({
      where: { userId: { in: ids } },
    });
    await prisma?.profile.deleteMany({ where: { id: { in: ids } } });
  });

  afterAll(async () => {
    await app?.close();
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
  });

  it('requires a session', async () => {
    const api = request(app.getHttpServer());
    await api.get('/profiles/me/preferences').expect(401);
    await api
      .patch('/profiles/me/preferences')
      .send({ theme: 'umbreon' })
      .expect(401);
  });

  it('returns the defaults to an account that never saved preferences, without writing anything', async () => {
    await request(app.getHttpServer())
      .get('/profiles/me/preferences')
      .set('Authorization', phoneA)
      .expect('Cache-Control', 'private, no-store')
      .expect(200, defaults);
    expect(
      await prisma.accountPreference.count({
        where: { userId: accountA.userId },
      }),
    ).toBe(0);
  });

  it('applies partial updates and restores them on a second device of the same account', async () => {
    const api = request(app.getHttpServer());
    await api
      .patch('/profiles/me/preferences')
      .set('Authorization', phoneA)
      .send({ theme: 'umbreon' })
      .expect(200, { ...defaults, theme: 'umbreon' });
    await api
      .patch('/profiles/me/preferences')
      .set('Authorization', phoneA)
      .send({ language: 'fr' })
      .expect(200, { theme: 'umbreon', darkMode: 'system', language: 'fr' });
    // Reconnexion sur un second appareil : mêmes valeurs.
    await api
      .get('/profiles/me/preferences')
      .set('Authorization', tabletA)
      .expect(200, { theme: 'umbreon', darkMode: 'system', language: 'fr' });
    // Un PATCH vide ne change rien.
    await api
      .patch('/profiles/me/preferences')
      .set('Authorization', tabletA)
      .send({})
      .expect(200, { theme: 'umbreon', darkMode: 'system', language: 'fr' });
  });

  it('isolates accounts: B neither sees nor changes the preferences of A', async () => {
    const api = request(app.getHttpServer());
    await api
      .patch('/profiles/me/preferences')
      .set('Authorization', phoneA)
      .send({ theme: 'glaceon', darkMode: 'dark' })
      .expect(200);
    await api
      .get('/profiles/me/preferences')
      .set('Authorization', phoneB)
      .expect(200, defaults);
    // Un identifiant dans le corps est refusé, jamais utilisé pour choisir le compte.
    await api
      .patch('/profiles/me/preferences')
      .set('Authorization', phoneB)
      .send({ userId: accountA.userId, theme: 'flareon' })
      .expect(400);
    await api
      .patch('/profiles/me/preferences')
      .set('Authorization', phoneB)
      .send({ theme: 'flareon' })
      .expect(200, { ...defaults, theme: 'flareon' });
    await api
      .get('/profiles/me/preferences')
      .set('Authorization', phoneA)
      .expect(200, { theme: 'glaceon', darkMode: 'dark', language: 'system' });
  });

  it('refuses invalid values and unknown fields with the common error format, without writing', async () => {
    const api = request(app.getHttpServer());
    const response = await api
      .patch('/profiles/me/preferences')
      .set('Authorization', phoneA)
      .send({ theme: 'umbreon', language: 'de' })
      .expect(400);
    expect(response.body).toMatchObject({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      errors: [{ field: 'language', code: 'INVALID_VALUE' }],
    });
    await api
      .patch('/profiles/me/preferences')
      .set('Authorization', phoneA)
      .send({ fontSize: 'large' })
      .expect(400);
    await api
      .get('/profiles/me/preferences')
      .set('Authorization', phoneA)
      .expect(200, defaults);
  });

  it('leaves the existing profile contract unchanged for clients that ignore preferences', async () => {
    const api = request(app.getHttpServer());
    await api
      .patch('/profiles/me/preferences')
      .set('Authorization', phoneA)
      .send({ theme: 'sylveon' })
      .expect(200);
    const profile = await api
      .get('/profiles/me')
      .set('Authorization', phoneA)
      .expect(200);
    expect(Object.keys(profile.body).sort()).toEqual([
      'avatarUrl',
      'contactMessage',
      'displayName',
      'id',
      'revision',
      'username',
      'visibility',
    ]);
  });
});
