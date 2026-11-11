import { bearerToken, hashToken } from './token';

describe('bearerToken', () => {
  it('extracts a well-formed bearer token', () => {
    expect(bearerToken('Bearer mock-token-user-a')).toBe('mock-token-user-a');
  });

  it('returns undefined when the header is missing', () => {
    expect(bearerToken(undefined)).toBeUndefined();
  });

  it.each([
    'mock-token-user-a',
    'Basic mock-token-user-a',
    'Bearer short',
    'Bearer has space inside token',
    `Bearer ${'a'.repeat(129)}`,
  ])('rejects the malformed header %p', (header) => {
    expect(bearerToken(header)).toBeUndefined();
  });
});

describe('hashToken', () => {
  it('returns the lowercase hex SHA-256 of the token text', () => {
    expect(hashToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});
