import {
  MOCK_TOKEN_USER_A,
  MOCK_TOKEN_USER_B,
  MOCK_USER_A_ID,
  MOCK_USER_B_ID,
  MockSessionLookup,
} from './mock-session.lookup';
import { hashToken } from './token';

describe('MockSessionLookup', () => {
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  it('resolves the mock token of user A to user A', async () => {
    const lookup = new MockSessionLookup();

    await expect(lookup.find(hashToken(MOCK_TOKEN_USER_A))).resolves.toEqual({
      userId: MOCK_USER_A_ID,
      username: 'TrainerA',
      role: 'user',
    });
  });

  it('resolves the mock token of user B to user B', async () => {
    const lookup = new MockSessionLookup();

    await expect(lookup.find(hashToken(MOCK_TOKEN_USER_B))).resolves.toEqual({
      userId: MOCK_USER_B_ID,
      username: 'TrainerB',
      role: 'user',
    });
  });

  it('returns null for any other token hash', async () => {
    const lookup = new MockSessionLookup();

    await expect(
      lookup.find(hashToken('unknown-token-0000')),
    ).resolves.toBeNull();
  });

  it('refuses to be created in production', () => {
    process.env.NODE_ENV = 'production';

    expect(() => new MockSessionLookup()).toThrow(/production/i);
  });
});
