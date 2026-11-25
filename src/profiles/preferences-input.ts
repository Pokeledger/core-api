import { validationFailed } from '../common/api-errors';

// P2A26E1-200 : valeurs permises, identiques à celles de l'app Android
// (`AppTheme.key`, mode sombre, `AppLanguage.tag`).
export const THEMES = [
  'eevee',
  'vaporeon',
  'jolteon',
  'flareon',
  'espeon',
  'umbreon',
  'leafeon',
  'glaceon',
  'sylveon',
] as const;
export const DARK_MODES = ['system', 'light', 'dark'] as const;
export const LANGUAGES = ['system', 'fr', 'en'] as const;

export interface Preferences {
  theme: (typeof THEMES)[number];
  darkMode: (typeof DARK_MODES)[number];
  language: (typeof LANGUAGES)[number];
}

// Défauts d'un compte sans préférence enregistrée, y compris les comptes existants :
// Évoli par défaut (décision client, thèmes Eeveelutions), mode et langue du système.
export const DEFAULT_PREFERENCES: Preferences = {
  theme: 'eevee',
  darkMode: 'system',
  language: 'system',
};

const allowed: { [K in keyof Preferences]: readonly string[] } = {
  theme: THEMES,
  darkMode: DARK_MODES,
  language: LANGUAGES,
};

const invalid = (field: string, code: string) =>
  validationFailed('Invalid preferences input', [{ field, code }]);

/** Modification partielle : seuls les champs présents changent. */
export function preferencesPatch(body: unknown): Partial<Preferences> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw invalid('body', 'INVALID_VALUE');
  }
  const changes: Partial<Preferences> = {};
  for (const [field, value] of Object.entries(body)) {
    if (!Object.hasOwn(allowed, field)) throw invalid(field, 'UNKNOWN_FIELD');
    const key = field as keyof Preferences;
    if (typeof value !== 'string' || !allowed[key].includes(value)) {
      throw invalid(field, 'INVALID_VALUE');
    }
    Object.assign(changes, { [key]: value });
  }
  return changes;
}
