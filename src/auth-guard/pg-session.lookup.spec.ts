import { PgSessionLookup, type SessionRow } from './pg-session.lookup';

const NOW = new Date('2026-11-08T12:00:00.000Z');
const USER_ID = '33333333-3333-4333-8333-333333333333';
const HASH = 'a'.repeat(64);

const row = (overrides: Partial<SessionRow> = {}): SessionRow => ({
  user_id: USER_ID,
  role: 'user',
  expires_at: new Date('2026-11-09T12:00:00.000Z'),
  ...overrides,
});

const lookupReturning = (rows: SessionRow[]) => {
  const queryRaw = jest.fn().mockResolvedValue(rows);
  const lookup = new PgSessionLookup({ $queryRaw: queryRaw }, () => NOW);
  return { lookup, queryRaw };
};

describe('PgSessionLookup', () => {
  it('returns the user and role of a valid session', async () => {
    const { lookup } = lookupReturning([row()]);

    await expect(lookup.find(HASH)).resolves.toEqual({
      userId: USER_ID,
      role: 'user',
    });
  });

  it('keeps the admin role', async () => {
    const { lookup } = lookupReturning([row({ role: 'admin' })]);

    await expect(lookup.find(HASH)).resolves.toEqual({
      userId: USER_ID,
      role: 'admin',
    });
  });

  it('returns null when the token hash is unknown', async () => {
    const { lookup } = lookupReturning([]);

    await expect(lookup.find(HASH)).resolves.toBeNull();
  });

  it('returns null when the session has expired', async () => {
    const { lookup } = lookupReturning([
      row({ expires_at: new Date('2026-11-08T11:59:59.000Z') }),
    ]);

    await expect(lookup.find(HASH)).resolves.toBeNull();
  });

  it('returns null at the exact expiry instant', async () => {
    const { lookup } = lookupReturning([row({ expires_at: NOW })]);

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
  });

  it('lets a database error propagate instead of treating it as no session', async () => {
    const failing = new PgSessionLookup(
      { $queryRaw: jest.fn().mockRejectedValue(new Error('db down')) },
      () => NOW,
    );

    await expect(failing.find(HASH)).rejects.toThrow('db down');
  });
});
