import type { PrismaService } from '../prisma/prisma.service';
import { ProfileDirectory } from './profile-directory.service';

const USER = '11111111-1111-4111-8111-111111111111';

describe('ProfileDirectory.ensure', () => {
  it('creates the profile, then attaches only this account offers still missing an owner', async () => {
    const order: string[] = [];
    const prisma = {
      profile: {
        createMany: jest.fn(() => {
          order.push('create');
          return Promise.resolve({ count: 1 });
        }),
        updateMany: jest.fn(() => {
          order.push('username');
          return Promise.resolve({ count: 0 });
        }),
      },
      $executeRaw: jest.fn(() => {
        order.push('offers');
        return Promise.resolve(1);
      }),
    };
    const directory = new ProfileDirectory(prisma as unknown as PrismaService);

    await directory.ensure({ userId: USER, username: 'Ash', role: 'user' });

    expect(order).toEqual(['create', 'username', 'offers']);
    expect(prisma.profile.createMany).toHaveBeenCalledWith({
      data: { id: USER, username: 'Ash', displayName: 'Ash' },
      skipDuplicates: true,
    });
    const [text, ...values] = prisma.$executeRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    const sql = text.join(' ');
    expect(sql).toContain('collection.trade_offers');
    expect(sql).toContain('item."userId"');
    expect(sql).toContain('offer.owner_id IS NULL');
    expect(values).toEqual([USER, USER]);
  });
});
