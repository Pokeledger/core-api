import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import type { ProfileDirectory } from '../social/profile-directory.service';
import { FriendsService } from './friends.service';

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const REQUEST = '0f1e2d3c-4b5a-4697-8a9b-0c1d2e3f4a5b';
const session = { userId: ME, username: 'TrainerA', role: 'user' as const };

const profile = (id: string, username: string) => ({
  id,
  username,
  displayName: username,
  visibility: 'private' as const,
  avatarId: null,
});
const row = (status = 'pending') => ({
  id: REQUEST,
  status,
  sender: profile(OTHER, 'TrainerB'),
  recipient: profile(ME, 'TrainerA'),
});

function setup() {
  const prisma = {
    profile: { findUnique: jest.fn(), findMany: jest.fn() },
    friendship: {
      findUnique: jest.fn().mockResolvedValue(null),
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn(),
      count: jest.fn(),
    },
    friendRequest: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      updateMany: jest.fn(),
      create: jest.fn(),
      count: jest.fn(),
    },
    $queryRaw: jest.fn(),
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((work: (tx: unknown) => unknown) =>
    work(prisma),
  );
  const directory = { ensure: jest.fn().mockResolvedValue(undefined) };
  const service = new FriendsService(
    prisma as unknown as PrismaService,
    directory as unknown as ProfileDirectory,
  );
  return { prisma, directory, service };
}

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return 'no error';
  } catch (error) {
    return (error as { getResponse?: () => { code?: string } }).getResponse?.()
      ?.code;
  }
};

describe('FriendsService', () => {
  describe('send', () => {
    it('creates the profile of the sender, then a pending request', async () => {
      const { prisma, directory, service } = setup();
      prisma.profile.findUnique.mockResolvedValue({ id: OTHER });
      prisma.friendRequest.create.mockResolvedValue({
        ...row(),
        sender: profile(ME, 'TrainerA'),
        recipient: profile(OTHER, 'TrainerB'),
      });

      const view = await service.send(session, OTHER);

      expect(directory.ensure).toHaveBeenCalledWith(session);
      expect(prisma.friendRequest.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { senderId: ME, recipientId: OTHER },
        }),
      );
      expect(view).toMatchObject({ id: REQUEST, status: 'pending' });
      expect(view.sender.id).toBe(ME);
    });

    it('answers 400 SELF when the recipient is the account itself', async () => {
      const { service } = setup();
      const error = await service.send(session, ME).catch((e: unknown) => e);
      expect(
        (error as { getResponse: () => unknown }).getResponse(),
      ).toMatchObject({
        code: 'VALIDATION_FAILED',
        errors: [{ field: 'recipientId', code: 'SELF' }],
      });
    });

    it('answers 404 for an unknown or malformed recipient', async () => {
      const { prisma, service } = setup();
      prisma.profile.findUnique.mockResolvedValue(null);
      expect(await codeOf(service.send(session, OTHER))).toBe(
        'PROFILE_NOT_FOUND',
      );
      expect(await codeOf(service.send(session, 'not-a-uuid'))).toBe(
        'PROFILE_NOT_FOUND',
      );
    });

    it('answers 409 when they are friends or a request is pending either way', async () => {
      const { prisma, service } = setup();
      prisma.profile.findUnique.mockResolvedValue({ id: OTHER });
      prisma.friendship.findUnique.mockResolvedValueOnce({ userLowId: ME });
      expect(await codeOf(service.send(session, OTHER))).toBe(
        'FRIEND_REQUEST_ALREADY_EXISTS',
      );
      prisma.friendRequest.findFirst.mockResolvedValueOnce({ id: REQUEST });
      expect(await codeOf(service.send(session, OTHER))).toBe(
        'FRIEND_REQUEST_ALREADY_EXISTS',
      );
      expect(prisma.friendRequest.create).not.toHaveBeenCalled();
    });

    it('turns a unique violation from a racing twin into 409', async () => {
      const { prisma, service } = setup();
      prisma.profile.findUnique.mockResolvedValue({ id: OTHER });
      prisma.friendRequest.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );
      expect(await codeOf(service.send(session, OTHER))).toBe(
        'FRIEND_REQUEST_ALREADY_EXISTS',
      );
    });
  });

  describe('accept and reject', () => {
    it('accepts a request addressed to the account and creates one ordered friendship', async () => {
      const { prisma, service } = setup();
      prisma.friendRequest.findFirst.mockResolvedValue({ senderId: OTHER });
      prisma.friendRequest.updateMany.mockResolvedValue({ count: 1 });
      prisma.friendRequest.findUniqueOrThrow.mockResolvedValue(row('accepted'));

      const view = await service.accept(ME, REQUEST);

      expect(prisma.friendRequest.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: REQUEST, recipientId: ME } }),
      );
      expect(prisma.friendship.createMany).toHaveBeenCalledWith({
        data: { userLowId: ME, userHighId: OTHER },
        skipDuplicates: true,
      });
      expect(view.status).toBe('accepted');
    });

    it('rejects without creating a friendship', async () => {
      const { prisma, service } = setup();
      prisma.friendRequest.findFirst.mockResolvedValue({ senderId: OTHER });
      prisma.friendRequest.updateMany.mockResolvedValue({ count: 1 });
      prisma.friendRequest.findUniqueOrThrow.mockResolvedValue(row('rejected'));

      const view = await service.reject(ME, REQUEST);

      expect(view.status).toBe('rejected');
      expect(prisma.friendship.createMany).not.toHaveBeenCalled();
    });

    it('answers 404 to anyone but the recipient', async () => {
      const { prisma, service } = setup();
      prisma.friendRequest.findFirst.mockResolvedValue(null);
      const error = await service.accept(OTHER, REQUEST).catch((e) => e);
      expect(error).toBeInstanceOf(NotFoundException);
      expect(
        (error as NotFoundException).getResponse() as { code: string },
      ).toMatchObject({ code: 'FRIEND_REQUEST_NOT_FOUND' });
    });

    it('answers 409 INVALID_TRANSITION when it was already answered', async () => {
      const { prisma, service } = setup();
      prisma.friendRequest.findFirst.mockResolvedValue({ senderId: OTHER });
      prisma.friendRequest.updateMany.mockResolvedValue({ count: 0 });
      const error = await service.reject(ME, REQUEST).catch((e) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect(
        (error as ConflictException).getResponse() as { code: string },
      ).toMatchObject({ code: 'INVALID_TRANSITION' });
      expect(prisma.friendship.createMany).not.toHaveBeenCalled();
    });
  });

  describe('listRequests', () => {
    it('lists pending requests, newest first, filtered by direction', async () => {
      const { prisma, service } = setup();
      prisma.friendRequest.findMany.mockResolvedValue([row()]);
      prisma.friendRequest.count.mockResolvedValue(1);

      const page = await service.listRequests(ME, {
        direction: 'incoming',
        page: 2,
        pageSize: 5,
      });

      expect(prisma.friendRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { recipientId: ME, status: 'pending' },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: 5,
          take: 5,
        }),
      );
      expect(page).toMatchObject({ page: 2, pageSize: 5, total: 1 });
      await service.listRequests(ME, {
        direction: 'outgoing',
        page: 1,
        pageSize: 5,
      });
      expect(prisma.friendRequest.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({ where: { senderId: ME, status: 'pending' } }),
      );
    });
  });

  describe('friends', () => {
    it('lists the friends in the order the database gave, as public profiles', async () => {
      const { prisma, service } = setup();
      prisma.$queryRaw.mockResolvedValue([{ id: OTHER }, { id: REQUEST }]);
      prisma.profile.findMany.mockResolvedValue([profile(OTHER, 'TrainerB')]);
      prisma.friendship.count.mockResolvedValue(2);

      const page = await service.listFriends(ME, { page: 1, pageSize: 20 });

      expect(page.items.map((p) => p.id)).toEqual([OTHER]);
      expect(Object.keys(page.items[0]).sort()).toEqual([
        'avatarUrl',
        'displayName',
        'id',
        'username',
        'visibility',
      ]);
      expect(page.total).toBe(2);
    });

    it('returns an empty page without reading profiles', async () => {
      const { prisma, service } = setup();
      prisma.$queryRaw.mockResolvedValue([]);
      prisma.friendship.count.mockResolvedValue(0);
      const page = await service.listFriends(ME, { page: 1, pageSize: 20 });
      expect(page.items).toEqual([]);
      expect(prisma.profile.findMany).not.toHaveBeenCalled();
    });

    it('removes a friendship and answers {id}; a non friend is 404 FRIEND_NOT_FOUND', async () => {
      const { prisma, service } = setup();
      prisma.friendship.deleteMany.mockResolvedValueOnce({ count: 1 });
      await expect(service.removeFriend(ME, OTHER)).resolves.toEqual({
        id: OTHER,
      });
      expect(prisma.friendship.deleteMany).toHaveBeenCalledWith({
        where: { userLowId: ME, userHighId: OTHER },
      });
      prisma.friendship.deleteMany.mockResolvedValueOnce({ count: 0 });
      expect(await codeOf(service.removeFriend(ME, OTHER))).toBe(
        'FRIEND_NOT_FOUND',
      );
    });
  });
});
