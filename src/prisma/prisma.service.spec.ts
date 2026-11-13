import { PrismaService } from './prisma.service';

describe('PrismaService', () => {
  const originalUrl = process.env.DATABASE_URL;

  afterEach(() => {
    if (originalUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalUrl;
    }
  });

  it.each([
    undefined,
    '',
    'file:./dev.db',
    'postgresql://localhost/',
    'not-a-url',
  ])('rejects an invalid PostgreSQL URL', (url) => {
    if (url === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = url;
    }
    expect(() => new PrismaService()).toThrow(
      'DATABASE_URL must be a valid PostgreSQL URL',
    );
  });

  it.each([
    'postgresql://localhost:5432/pokeledger',
    'postgres://localhost:5432/pokeledger',
  ])('accepts a PostgreSQL connection URL', async (url) => {
    process.env.DATABASE_URL = url;
    const prisma = new PrismaService();
    await prisma.onModuleDestroy();
  });
});
