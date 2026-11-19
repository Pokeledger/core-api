import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import {
  MOCK_TOKEN_USER_A,
  MOCK_USER_A_ID,
  MOCK_USER_B_ID,
} from '../src/auth-guard/mock-session.lookup';
import {
  CATALOG_QUEUE_EVENTS_TOKEN,
  CATALOG_QUEUE_TOKEN,
} from '../src/catalog/catalog-queue.service';
import {
  CatalogVerifier,
  StubCatalogVerifier,
} from '../src/collection/catalog-verifier';
import { PrismaService } from '../src/prisma/prisma.service';

const asA = { Authorization: `Bearer ${MOCK_TOKEN_USER_A}` };
const REQUEST = '0f1e2d3c-4b5a-4697-8a9b-0c1d2e3f4a5b';

// Champs de PublicProfileDto, FriendRequestDto, PersonDto, ProfilePageDto et PeoplePageDto
// du frontend (TradesDtos.kt, ProfileDtos.kt, SocialApi.kt).
const PUBLIC_PROFILE_KEYS = [
  'avatarUrl',
  'displayName',
  'id',
  'username',
  'visibility',
];
const FRIEND_REQUEST_KEYS = ['id', 'recipient', 'sender', 'status'];
const PERSON_KEYS = ['canView', 'profile', 'relationship'];
const PAGE_KEYS = ['items', 'page', 'pageSize', 'total'];

const profile = (
  id: string,
  username: string,
  visibility: 'public' | 'private' = 'public',
) => ({ id, username, displayName: username, visibility, avatarId: null });
const requestRow = (status = 'pending') => ({
  id: REQUEST,
  status,
  sender: profile(MOCK_USER_B_ID, 'TrainerB'),
  recipient: profile(MOCK_USER_A_ID, 'TrainerA'),
});

describe('Friends and public profiles over HTTP (e2e, mocked Prisma)', () => {
  let app: INestApplication<App>;
  const prisma = {
    profile: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      createMany: jest.fn(),
      updateMany: jest.fn(),
    },
    friendship: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      createMany: jest.fn(),
      deleteMany: jest.fn(),
      count: jest.fn(),
    },
    friendRequest: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      updateMany: jest.fn(),
      create: jest.fn(),
      count: jest.fn(),
    },
    $queryRaw: jest.fn(),
    $executeRaw: jest.fn(),
    $transaction: jest.fn(),
  };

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
    const fns = [
      ...Object.values(prisma.profile),
      ...Object.values(prisma.friendship),
      ...Object.values(prisma.friendRequest),
      prisma.$queryRaw,
      prisma.$executeRaw,
      prisma.$transaction,
    ];
    for (const fn of fns) fn.mockReset();
    prisma.friendship.findMany.mockResolvedValue([]);
    prisma.friendRequest.findMany.mockResolvedValue([]);
    prisma.friendship.findUnique.mockResolvedValue(null);
    prisma.friendRequest.findFirst.mockResolvedValue(null);
    prisma.profile.createMany.mockResolvedValue({ count: 0 });
    prisma.profile.updateMany.mockResolvedValue({ count: 0 });
    prisma.$executeRaw.mockResolvedValue(0);
    prisma.$transaction.mockImplementation((work: (tx: unknown) => unknown) =>
      work(prisma),
    );
  });

  it.each([
    ['get', '/profiles?username=a'],
    ['get', `/profiles/${MOCK_USER_B_ID}`],
    ['post', '/friend-requests'],
    ['get', '/friend-requests?direction=incoming'],
    ['post', `/friend-requests/${REQUEST}/accept`],
    ['post', `/friend-requests/${REQUEST}/reject`],
    ['get', '/friends'],
    ['delete', `/friends/${MOCK_USER_B_ID}`],
  ] as const)(
    'answers 401 UNAUTHORIZED to %s %s without a token',
    async (verb, path) => {
      const response = await request(app.getHttpServer())
        [verb](path)
        .expect(401);
      expect(response.body).toMatchObject({ code: 'UNAUTHORIZED' });
    },
  );

  describe('GET /profiles/:profileId', () => {
    it('answers a PublicProfile and still lets /profiles/me through', async () => {
      prisma.profile.findUnique.mockResolvedValue(
        profile(MOCK_USER_B_ID, 'TrainerB'),
      );
      const response = await request(app.getHttpServer())
        .get(`/profiles/${MOCK_USER_B_ID}`)
        .set(asA)
        .expect(200);
      expect(Object.keys(response.body).sort()).toEqual(PUBLIC_PROFILE_KEYS);
      expect(response.body).toMatchObject({
        id: MOCK_USER_B_ID,
        visibility: 'public',
        avatarUrl: null,
      });

      prisma.profile.findUnique.mockResolvedValue({
        ...profile(MOCK_USER_A_ID, 'TrainerA'),
        contactMessage: null,
        revision: 0,
      });
      const own = await request(app.getHttpServer())
        .get('/profiles/me')
        .set(asA)
        .expect(200);
      expect(own.body).toHaveProperty('revision');
    });

    it('answers 404 PROFILE_NOT_FOUND when unknown, private and not a friend, or not a UUID', async () => {
      prisma.profile.findUnique.mockResolvedValueOnce(null);
      const unknown = await request(app.getHttpServer())
        .get(`/profiles/${MOCK_USER_B_ID}`)
        .set(asA)
        .expect(404);
      expect(unknown.body).toMatchObject({ code: 'PROFILE_NOT_FOUND' });

      prisma.profile.findUnique.mockResolvedValueOnce(
        profile(MOCK_USER_B_ID, 'TrainerB', 'private'),
      );
      await request(app.getHttpServer())
        .get(`/profiles/${MOCK_USER_B_ID}`)
        .set(asA)
        .expect(404);

      const bad = await request(app.getHttpServer())
        .get('/profiles/ondine')
        .set(asA)
        .expect(404);
      expect(bad.body).toMatchObject({ code: 'PROFILE_NOT_FOUND' });
    });

    it('shows a private profile to a friend', async () => {
      prisma.profile.findUnique.mockResolvedValue(
        profile(MOCK_USER_B_ID, 'TrainerB', 'private'),
      );
      prisma.friendship.findUnique.mockResolvedValue({ userLowId: 'x' });
      await request(app.getHttpServer())
        .get(`/profiles/${MOCK_USER_B_ID}`)
        .set(asA)
        .expect(200);
    });
  });

  describe('GET /profiles?username=', () => {
    it('answers a PeoplePage of {profile, canView, relationship}', async () => {
      prisma.$queryRaw
        .mockResolvedValueOnce([{ id: MOCK_USER_B_ID }])
        .mockResolvedValueOnce([{ total: 1 }]);
      prisma.profile.findMany.mockResolvedValue([
        profile(MOCK_USER_B_ID, 'TrainerB', 'private'),
      ]);
      prisma.friendRequest.findMany.mockResolvedValue([
        { senderId: MOCK_USER_B_ID, recipientId: MOCK_USER_A_ID },
      ]);

      const response = await request(app.getHttpServer())
        .get('/profiles?username=train&page=1&pageSize=30')
        .set(asA)
        .expect(200);

      expect(Object.keys(response.body).sort()).toEqual(PAGE_KEYS);
      expect(Object.keys(response.body.items[0]).sort()).toEqual(PERSON_KEYS);
      expect(Object.keys(response.body.items[0].profile).sort()).toEqual(
        PUBLIC_PROFILE_KEYS,
      );
      expect(response.body).toMatchObject({
        page: 1,
        pageSize: 30,
        total: 1,
        items: [{ canView: false, relationship: 'incoming' }],
      });
    });

    it('answers an empty page for an empty search and 400 for a bad query', async () => {
      const empty = await request(app.getHttpServer())
        .get('/profiles?username=')
        .set(asA)
        .expect(200);
      expect(empty.body).toEqual({
        items: [],
        page: 1,
        pageSize: 20,
        total: 0,
      });
      expect(prisma.$queryRaw).not.toHaveBeenCalled();

      await request(app.getHttpServer())
        .get('/profiles?username=a&pageSize=101')
        .set(asA)
        .expect(400);
      await request(app.getHttpServer())
        .get('/profiles?username=a&name=b')
        .set(asA)
        .expect(400);
    });
  });

  describe('POST /friend-requests', () => {
    it('answers 201 with the FriendRequestDto', async () => {
      prisma.profile.findUnique.mockResolvedValue({ id: MOCK_USER_B_ID });
      prisma.friendRequest.create.mockResolvedValue({
        ...requestRow(),
        sender: profile(MOCK_USER_A_ID, 'TrainerA'),
        recipient: profile(MOCK_USER_B_ID, 'TrainerB'),
      });

      const response = await request(app.getHttpServer())
        .post('/friend-requests')
        .set(asA)
        .send({ recipientId: MOCK_USER_B_ID })
        .expect(201);

      expect(Object.keys(response.body).sort()).toEqual(FRIEND_REQUEST_KEYS);
      expect(Object.keys(response.body.sender).sort()).toEqual(
        PUBLIC_PROFILE_KEYS,
      );
      expect(response.body).toMatchObject({
        id: REQUEST,
        status: 'pending',
        sender: { id: MOCK_USER_A_ID },
        recipient: { id: MOCK_USER_B_ID },
      });
    });

    it('answers 400 VALIDATION_FAILED (SELF, REQUIRED)', async () => {
      const self = await request(app.getHttpServer())
        .post('/friend-requests')
        .set(asA)
        .send({ recipientId: MOCK_USER_A_ID })
        .expect(400);
      expect(self.body).toMatchObject({
        code: 'VALIDATION_FAILED',
        errors: [{ field: 'recipientId', code: 'SELF' }],
      });
      const missing = await request(app.getHttpServer())
        .post('/friend-requests')
        .set(asA)
        .send({})
        .expect(400);
      expect(missing.body.errors).toEqual([
        { field: 'recipientId', code: 'REQUIRED' },
      ]);
    });

    it('answers 404 PROFILE_NOT_FOUND and 409 FRIEND_REQUEST_ALREADY_EXISTS', async () => {
      prisma.profile.findUnique.mockResolvedValueOnce(null);
      const unknown = await request(app.getHttpServer())
        .post('/friend-requests')
        .set(asA)
        .send({ recipientId: MOCK_USER_B_ID })
        .expect(404);
      expect(unknown.body).toMatchObject({ code: 'PROFILE_NOT_FOUND' });

      prisma.profile.findUnique.mockResolvedValue({ id: MOCK_USER_B_ID });
      prisma.friendRequest.findFirst.mockResolvedValue({ id: REQUEST });
      const twice = await request(app.getHttpServer())
        .post('/friend-requests')
        .set(asA)
        .send({ recipientId: MOCK_USER_B_ID })
        .expect(409);
      expect(twice.body).toMatchObject({
        code: 'FRIEND_REQUEST_ALREADY_EXISTS',
      });
    });
  });

  describe('GET /friend-requests', () => {
    it('answers a page of FriendRequestDto for each direction', async () => {
      prisma.friendRequest.findMany.mockResolvedValue([requestRow()]);
      prisma.friendRequest.count.mockResolvedValue(1);
      const response = await request(app.getHttpServer())
        .get('/friend-requests?direction=incoming&page=1&pageSize=30')
        .set(asA)
        .expect(200);
      expect(Object.keys(response.body).sort()).toEqual(PAGE_KEYS);
      expect(Object.keys(response.body.items[0]).sort()).toEqual(
        FRIEND_REQUEST_KEYS,
      );
      await request(app.getHttpServer())
        .get('/friend-requests?direction=outgoing')
        .set(asA)
        .expect(200);
    });

    it('answers 400 INVALID_QUERY without a valid direction', async () => {
      const response = await request(app.getHttpServer())
        .get('/friend-requests')
        .set(asA)
        .expect(400);
      expect(response.body).toMatchObject({
        code: 'INVALID_QUERY',
        errors: [{ field: 'direction', code: 'INVALID' }],
      });
    });
  });

  describe('POST /friend-requests/:id/accept and reject', () => {
    it('accepts with 200 and the answered FriendRequestDto', async () => {
      prisma.friendRequest.findFirst.mockResolvedValue({
        senderId: MOCK_USER_B_ID,
      });
      prisma.friendRequest.updateMany.mockResolvedValue({ count: 1 });
      prisma.friendRequest.findUniqueOrThrow.mockResolvedValue(
        requestRow('accepted'),
      );
      prisma.friendship.createMany.mockResolvedValue({ count: 1 });

      const response = await request(app.getHttpServer())
        .post(`/friend-requests/${REQUEST}/accept`)
        .set(asA)
        .expect(200);

      expect(Object.keys(response.body).sort()).toEqual(FRIEND_REQUEST_KEYS);
      expect(response.body.status).toBe('accepted');
      expect(prisma.friendship.createMany).toHaveBeenCalledTimes(1);
    });

    it('rejects with 200', async () => {
      prisma.friendRequest.findFirst.mockResolvedValue({
        senderId: MOCK_USER_B_ID,
      });
      prisma.friendRequest.updateMany.mockResolvedValue({ count: 1 });
      prisma.friendRequest.findUniqueOrThrow.mockResolvedValue(
        requestRow('rejected'),
      );
      const response = await request(app.getHttpServer())
        .post(`/friend-requests/${REQUEST}/reject`)
        .set(asA)
        .expect(200);
      expect(response.body.status).toBe('rejected');
      expect(prisma.friendship.createMany).not.toHaveBeenCalled();
    });

    it('answers 404 FRIEND_REQUEST_NOT_FOUND (not the recipient, or not a UUID) and 409 INVALID_TRANSITION', async () => {
      prisma.friendRequest.findFirst.mockResolvedValueOnce(null);
      const other = await request(app.getHttpServer())
        .post(`/friend-requests/${REQUEST}/accept`)
        .set(asA)
        .expect(404);
      expect(other.body).toMatchObject({ code: 'FRIEND_REQUEST_NOT_FOUND' });
      await request(app.getHttpServer())
        .post('/friend-requests/abc/reject')
        .set(asA)
        .expect(404);

      prisma.friendRequest.findFirst.mockResolvedValue({
        senderId: MOCK_USER_B_ID,
      });
      prisma.friendRequest.updateMany.mockResolvedValue({ count: 0 });
      const answered = await request(app.getHttpServer())
        .post(`/friend-requests/${REQUEST}/accept`)
        .set(asA)
        .expect(409);
      expect(answered.body).toMatchObject({ code: 'INVALID_TRANSITION' });
    });
  });

  describe('GET /friends and DELETE /friends/:profileId', () => {
    it('answers a ProfilePageDto of public profiles', async () => {
      prisma.$queryRaw.mockResolvedValue([{ id: MOCK_USER_B_ID }]);
      prisma.profile.findMany.mockResolvedValue([
        profile(MOCK_USER_B_ID, 'TrainerB', 'private'),
      ]);
      prisma.friendship.count.mockResolvedValue(1);
      const response = await request(app.getHttpServer())
        .get('/friends?page=1&pageSize=30')
        .set(asA)
        .expect(200);
      expect(Object.keys(response.body).sort()).toEqual(PAGE_KEYS);
      expect(Object.keys(response.body.items[0]).sort()).toEqual(
        PUBLIC_PROFILE_KEYS,
      );
      expect(response.body.total).toBe(1);
    });

    it('removes a friend with 200 {id}, and answers 404 FRIEND_NOT_FOUND otherwise', async () => {
      prisma.friendship.deleteMany.mockResolvedValueOnce({ count: 1 });
      const removed = await request(app.getHttpServer())
        .delete(`/friends/${MOCK_USER_B_ID}`)
        .set(asA)
        .expect(200);
      expect(removed.body).toEqual({ id: MOCK_USER_B_ID });

      prisma.friendship.deleteMany.mockResolvedValueOnce({ count: 0 });
      const missing = await request(app.getHttpServer())
        .delete(`/friends/${MOCK_USER_B_ID}`)
        .set(asA)
        .expect(404);
      expect(missing.body).toMatchObject({ code: 'FRIEND_NOT_FOUND' });
      await request(app.getHttpServer())
        .delete('/friends/nobody')
        .set(asA)
        .expect(404);
    });
  });
});
