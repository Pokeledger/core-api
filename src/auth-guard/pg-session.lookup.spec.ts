import { Logger } from '@nestjs/common';
import { PgSessionLookup, type SessionRow } from './pg-session.lookup';

const USER_ID = '33333333-3333-4333-8333-333333333333';
const HASH = 'a'.repeat(64);

const row = (overrides: Partial<SessionRow> = {}): SessionRow => ({
  user_id: USER_ID,
  username: 'TrainerA',
  role: 'user',
  ...overrides,
});

const lookupReturning = (rows: SessionRow[]) => {
  const queryRaw = jest.fn().mockResolvedValue(rows);
  const lookup = new PgSessionLookup({ $queryRaw: queryRaw });
  return { lookup, queryRaw };
};

describe('PgSessionLookup', () => {
  it('returns the user and role of a valid session', async () => {
    const { lookup } = lookupReturning([row()]);

    await expect(lookup.find(HASH)).resolves.toEqual({
      userId: USER_ID,
      username: 'TrainerA',
      role: 'user',
    });
  });

  it('keeps the admin role', async () => {
    const { lookup } = lookupReturning([row({ role: 'admin' })]);

    await expect(lookup.find(HASH)).resolves.toEqual({
      userId: USER_ID,
      username: 'TrainerA',
      role: 'admin',
    });
  });

  it('returns null when the token hash is unknown', async () => {
    const { lookup } = lookupReturning([]);

    await expect(lookup.find(HASH)).resolves.toBeNull();
  });

  it('returns null when the stored role is not a known role', async () => {
    const { lookup } = lookupReturning([row({ role: 'superuser' })]);

    await expect(lookup.find(HASH)).resolves.toBeNull();
  });

  it('asks the database with the token hash as a bound parameter', async () => {
    const { lookup, queryRaw } = lookupReturning([row()]);

    await lookup.find(HASH);

    expect(queryRaw).toHaveBeenCalledTimes(1);
    const [strings, ...values] = queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    expect(values).toEqual([HASH]);
    expect(strings.join('?')).toContain('auth.sessions');
    // L'expiration est filtree par la base : une session expiree n'est pas renvoyee.
    expect(strings.join('?')).toContain('expires_at > now()');
  });

  it('lets a database error propagate instead of treating it as no session', async () => {
    const failing = new PgSessionLookup({
      $queryRaw: jest.fn().mockRejectedValue(new Error('db down')),
    });

    await expect(failing.find(HASH)).rejects.toThrow('db down');
  });

  describe('startup check', () => {
    it('refuses to start when auth.sessions has no username column', async () => {
      const { lookup } = lookupReturning([]);

      await expect(lookup.onModuleInit()).rejects.toThrow(
        '20261118110000_session_username',
      );
    });

    it('starts when the column exists', async () => {
      const { lookup } = lookupReturning([{ found: 1 } as never]);

      await expect(lookup.onModuleInit()).resolves.toBeUndefined();
    });

    it('does not throw when the database cannot be queried', async () => {
      const error = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const lookup = new PgSessionLookup({
        $queryRaw: jest.fn().mockRejectedValue(new Error('down')),
      });

      await expect(lookup.onModuleInit()).resolves.toBeUndefined();
      expect(error).toHaveBeenCalled();
      error.mockRestore();
    });
  });
});
