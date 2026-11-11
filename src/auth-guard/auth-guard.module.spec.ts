import type { PrismaService } from '../prisma/prisma.service';
import { createSessionLookup } from './auth-guard.module';
import { MockSessionLookup } from './mock-session.lookup';
import { PgSessionLookup } from './pg-session.lookup';

const prisma = { $queryRaw: jest.fn() } as unknown as PrismaService;

describe('createSessionLookup', () => {
  it('reads auth.sessions in production', () => {
    const lookup = createSessionLookup(prisma, { NODE_ENV: 'production' });

    expect(lookup).toBeInstanceOf(PgSessionLookup);
  });

  it('uses the mock sessions in development', () => {
    const lookup = createSessionLookup(prisma, { NODE_ENV: 'development' });

    expect(lookup).toBeInstanceOf(MockSessionLookup);
  });

  it('uses the mock sessions when NODE_ENV is not set', () => {
    const lookup = createSessionLookup(prisma, {});

    expect(lookup).toBeInstanceOf(MockSessionLookup);
  });
});
