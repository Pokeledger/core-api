import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppController } from '../src/app.controller';
import { AppService } from '../src/app.service';
import { SessionLookup } from '../src/auth-guard';
import { hashToken } from '../src/auth-guard/token';
import { ApiExceptionFilter } from '../src/common/http-exception.filter';
import { GoalsModule } from '../src/goals/goals.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { ProfilesModule } from '../src/profiles/profiles.module';
import { ProfileDirectory } from '../src/social/profile-directory.service';

const describeDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const searcher = {
  userId: randomUUID(),
  username: 'Searcher_177',
  role: 'user',
};
const newcomer = {
  userId: randomUUID(),
  username: 'Newcomer_177',
  role: 'user',
};
const racer = { userId: randomUUID(), username: 'Racer_177', role: 'user' };
const quiet = {
  userId: randomUUID(),
  username: 'Quiet_177',
  role: 'user',
};
const sessions = new Map<string, typeof searcher>([
  [hashToken('first-call-searcher-token'), searcher],
  [hashToken('first-call-newcomer-token'), newcomer],
  [hashToken('first-call-racer-token'), racer],
  [hashToken('first-call-quiet-token'), quiet],
]);
const auth = (name: string) => `Bearer first-call-${name}-token`;
const ids = [searcher.userId, newcomer.userId, racer.userId, quiet.userId];

describeDb(
  'Profile created at the first authenticated call (PostgreSQL)',
  () => {
    let app: INestApplication<App>;
    let prisma: PrismaService;
    let directory: ProfileDirectory;
    const originalDatabaseUrl = process.env.DATABASE_URL;

    beforeAll(async () => {
      process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
      // GoalsModule : une route protegee qui n'a rien de social ; ProfilesModule : la recherche.
      const module = await Test.createTestingModule({
        imports: [GoalsModule, ProfilesModule],
        controllers: [AppController],
        providers: [AppService],
      })
        .overrideProvider(SessionLookup)
        .useValue({
          find: (hash: string) => Promise.resolve(sessions.get(hash) ?? null),
        })
        .compile();
      prisma = module.get(PrismaService);
      directory = module.get(ProfileDirectory);
      await removeTestProfiles();
      app = module.createNestApplication();
      app.useGlobalFilters(new ApiExceptionFilter());
      await app.init();
    });

    afterAll(async () => {
      await removeTestProfiles();
      await app?.close();
      if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = originalDatabaseUrl;
    });

    // Par pseudo aussi : un essai interrompu a pu laisser des profils d'une autre execution.
    const removeTestProfiles = () =>
      prisma.profile.deleteMany({
        where: {
          OR: [{ id: { in: ids } }, { username: { endsWith: '_177' } }],
        },
      });

    const profileOf = (id: string) =>
      prisma.profile.findUnique({ where: { id } });

    it('does not create any profile for health checks or refused tokens', async () => {
      const api = request(app.getHttpServer());
      await api.get('/health/live').expect(200);
      await api.get('/goals').expect(401);
      await api
        .get('/goals')
        .set('Authorization', 'Bearer unknown-token-0123456789')
        .expect(401);

      expect(await prisma.profile.count({ where: { id: { in: ids } } })).toBe(
        0,
      );
    });

    it('creates a private profile with the session username on a call that is not social', async () => {
      await request(app.getHttpServer())
        .get('/goals')
        .set('Authorization', auth('newcomer'))
        .expect(200);

      expect(await profileOf(newcomer.userId)).toMatchObject({
        username: newcomer.username,
        displayName: newcomer.username,
        visibility: 'private',
        revision: 0,
      });
    });

    it('lets another account find by username a newcomer who never opened a social screen', async () => {
      const response = await request(app.getHttpServer())
        .get('/profiles')
        .query({ username: 'Newcomer_177' })
        .set('Authorization', auth('searcher'))
        .expect(200);

      const body = response.body as {
        items: { profile: { id: string; username: string } }[];
      };
      expect(body.items.map((item) => item.profile.id)).toEqual([
        newcomer.userId,
      ]);
    });

    it('keeps the username aligned with the session and does not touch the rest', async () => {
      await prisma.profile.update({
        where: { id: newcomer.userId },
        data: { displayName: 'Chosen name', visibility: 'public', revision: 4 },
      });
      sessions.set(hashToken('first-call-newcomer-token'), {
        ...newcomer,
        username: 'Renamed_177',
      });

      await request(app.getHttpServer())
        .get('/goals')
        .set('Authorization', auth('newcomer'))
        .expect(200);

      expect(await profileOf(newcomer.userId)).toMatchObject({
        username: 'Renamed_177',
        displayName: 'Chosen name',
        visibility: 'public',
        revision: 4,
      });
    });

    it('creates one single profile when the first two calls arrive together', async () => {
      const call = () =>
        request(app.getHttpServer())
          .get('/goals')
          .set('Authorization', auth('racer'));

      const statuses = (await Promise.all([call(), call(), call()])).map(
        (response) => response.status,
      );

      expect(statuses).toEqual([200, 200, 200]);
      expect(await prisma.profile.count({ where: { id: racer.userId } })).toBe(
        1,
      );
    });

    it('does not ask the database again on the next calls of a known account', async () => {
      const ensure = jest.spyOn(directory, 'ensure');
      const call = () =>
        request(app.getHttpServer())
          .get('/goals')
          .set('Authorization', auth('quiet'))
          .expect(200);

      await call();
      await call();
      await call();

      // `quiet` n'est pas encore connu de ce processus : une seule creation, puis rien.
      expect(ensure).toHaveBeenCalledTimes(1);
      ensure.mockRestore();
    });
  },
);
