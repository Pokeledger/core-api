import { BadRequestException } from '@nestjs/common';
import { preferencesPatch } from './preferences-input';

function fieldErrorOf(body: unknown) {
  try {
    preferencesPatch(body);
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    return ((error as BadRequestException).getResponse() as { errors: unknown })
      .errors;
  }
  throw new Error('expected a validation error');
}

describe('preferencesPatch (P2A26E1-200)', () => {
  it('keeps only the fields that are sent (partial update)', () => {
    expect(preferencesPatch({ theme: 'umbreon' })).toEqual({
      theme: 'umbreon',
    });
    expect(preferencesPatch({ language: 'fr', darkMode: 'dark' })).toEqual({
      language: 'fr',
      darkMode: 'dark',
    });
    expect(preferencesPatch({})).toEqual({});
  });

  it('accepts every Android theme key', () => {
    for (const theme of [
      'eevee',
      'vaporeon',
      'jolteon',
      'flareon',
      'espeon',
      'umbreon',
      'leafeon',
      'glaceon',
      'sylveon',
    ]) {
      expect(preferencesPatch({ theme })).toEqual({ theme });
    }
  });

  it.each([
    [{ theme: 'pikachu' }, 'theme', 'INVALID_VALUE'],
    [{ theme: 'Eevee' }, 'theme', 'INVALID_VALUE'],
    [{ darkMode: true }, 'darkMode', 'INVALID_VALUE'],
    [{ language: 'de' }, 'language', 'INVALID_VALUE'],
    [{ language: null }, 'language', 'INVALID_VALUE'],
    [{ fontSize: 'large' }, 'fontSize', 'UNKNOWN_FIELD'],
    [{ userId: 'someone-else' }, 'userId', 'UNKNOWN_FIELD'],
    [[], 'body', 'INVALID_VALUE'],
    [null, 'body', 'INVALID_VALUE'],
  ])('refuses %j', (body, field, code) => {
    expect(fieldErrorOf(body)).toEqual([{ field, code }]);
  });

  it('does not accept prototype keys as fields', () => {
    expect(fieldErrorOf(JSON.parse('{"__proto__":{"theme":"eevee"}}'))).toEqual(
      [{ field: '__proto__', code: 'UNKNOWN_FIELD' }],
    );
  });
});
