import type { PrismaService } from '../prisma/prisma.service';
import type { SocialGraphService } from '../social/social-graph.service';
import { PeopleService } from './people.service';

const ME = '11111111-1111-4111-8111-111111111111';
const A = '22222222-2222-4222-8222-222222222222';
const B = '33333333-3333-4333-8333-333333333333';
const C = '44444444-4444-4444-8444-444444444444';

const profile = (
  id: string,
  username: string,
  visibility: 'public' | 'private' = 'public',
) => ({ id, username, displayName: username, visibility, avatarId: null });

function setup() {
  const prisma = {
    profile: { findUnique: jest.fn(), findMany: jest.fn() },
    friendship: { findMany: jest.fn().mockResolvedValue([]) },
    friendRequest: { findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest.fn(),
  };
  const graph = { canView: jest.fn() };
  const service = new PeopleService(
    prisma as unknown as PrismaService,
    graph as unknown as SocialGraphService,
  );
  return { prisma, graph, service };
}

describe('PeopleService', () => {
  describe('read', () => {
    it('answers the public profile when the viewer may see it', async () => {
      const { prisma, graph, service } = setup();
      prisma.profile.findUnique.mockResolvedValue(profile(A, 'Ondine'));
      graph.canView.mockResolvedValue(true);

      await expect(service.read(ME, A)).resolves.toEqual({
        id: A,
        username: 'Ondine',
        visibility: 'public',
        displayName: 'Ondine',
        avatarUrl: null,
      });
    });

    it.each([
      ['unknown', null, true],
      ['private and not a friend', profile(A, 'Ondine', 'private'), false],
    ])('answers 404 PROFILE_NOT_FOUND when %s', async (_name, row, can) => {
      const { prisma, graph, service } = setup();
      prisma.profile.findUnique.mockResolvedValue(row);
      graph.canView.mockResolvedValue(can);
      const error = await service.read(ME, A).catch((e: unknown) => e);
      expect(
        (error as { getResponse: () => unknown }).getResponse(),
      ).toMatchObject({ code: 'PROFILE_NOT_FOUND' });
    });
  });

  describe('search', () => {
    it('returns an empty page for an empty search without any query', async () => {
      const { prisma, service } = setup();
      const page = await service.search(ME, {
        username: '',
        page: 1,
        pageSize: 30,
      });
      expect(page).toEqual({ items: [], page: 1, pageSize: 30, total: 0 });
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('keeps the order of the database and fills canView and relationship', async () => {
      const { prisma, service } = setup();
      prisma.$queryRaw
        .mockResolvedValueOnce([{ id: B }, { id: A }, { id: C }])
        .mockResolvedValueOnce([{ total: 3 }]);
      prisma.profile.findMany.mockResolvedValue([
        profile(A, 'ondine'),
        profile(B, 'Ondin', 'private'),
        profile(C, 'Zondine', 'private'),
      ]);
      prisma.friendship.findMany.mockResolvedValue([
        { userLowId: ME, userHighId: B },
      ]);
      prisma.friendRequest.findMany.mockResolvedValue([
        { senderId: ME, recipientId: A },
        { senderId: C, recipientId: ME },
      ]);

      const page = await service.search(ME, {
        username: 'ond',
        page: 1,
        pageSize: 30,
      });

      expect(page.total).toBe(3);
      expect(
        page.items.map((i) => [i.profile.id, i.canView, i.relationship]),
      ).toEqual([
        [B, true, 'friend'],
        [A, true, 'outgoing'],
        [C, false, 'incoming'],
      ]);
      expect(Object.keys(page.items[0]).sort()).toEqual([
        'canView',
        'profile',
        'relationship',
      ]);
    });
  });
});
