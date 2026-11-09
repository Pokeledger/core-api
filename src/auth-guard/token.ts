import { createHash } from 'node:crypto';

// Extrait le token de « Authorization: Bearer <token> ». Un token valide est du base64url
// (43 caractères, 32 octets aléatoires ; format confirmé par
// pokeledger-auth/docs/architecture.md, section « Format du token »). Toute autre forme est refusée avant d'interroger la base.
const BEARER = /^Bearer ([A-Za-z0-9_-]{16,128})$/i;

export function bearerToken(header: string | undefined): string | undefined {
  return header ? BEARER.exec(header.trim())?.[1] : undefined;
}

// Le contrat avec Auth : token_hash est le SHA-256 du TEXTE du token (la chaîne de l'en-tête,
// en UTF-8), en hexadécimal minuscule (docs/architecture.md, section 3).
export const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');
