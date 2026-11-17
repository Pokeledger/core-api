import { BadRequestException } from '@nestjs/common';
import { MAX_INT4 } from '../common/api-errors';

// Curseur opaque de `GET /history/events` (docs/api/history.md) : la POSITION du dernier
// evenement lu, `<date ISO>|<id>` en base64url. Il ne se decale pas quand de nouveaux
// evenements arrivent en tete, contrairement a un numero de page (RM-HIS-05).

export interface HistoryPosition {
  occurredAt: Date;
  id: number;
}

const BASE64URL = /^[A-Za-z0-9_-]+$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const DIGITS = /^\d+$/;

export const invalidCursor = () =>
  new BadRequestException({
    code: 'INVALID_CURSOR',
    message: 'The cursor cannot be read',
  });

export function encodeCursor({ occurredAt, id }: HistoryPosition): string {
  return Buffer.from(`${occurredAt.toISOString()}|${id}`).toString('base64url');
}

export function decodeCursor(cursor: string): HistoryPosition {
  if (!BASE64URL.test(cursor)) throw invalidCursor();
  const [date, id, ...extra] = Buffer.from(cursor, 'base64url')
    .toString('utf8')
    .split('|');
  if (
    extra.length > 0 ||
    !ISO_DATE.test(date ?? '') ||
    !DIGITS.test(id ?? '')
  ) {
    throw invalidCursor();
  }
  const occurredAt = new Date(date);
  const position = Number(id);
  // Un identifiant de serie commence a 1 : avec `id = 0`, `id < 0` ne serait jamais vrai et les
  // evenements de la date exacte du curseur seraient sautes en silence.
  if (
    Number.isNaN(occurredAt.getTime()) ||
    position < 1 ||
    position > MAX_INT4
  ) {
    throw invalidCursor();
  }
  return { occurredAt, id: position };
}
