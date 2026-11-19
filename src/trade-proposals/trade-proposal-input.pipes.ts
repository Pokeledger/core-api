import { Injectable, type PipeTransform } from '@nestjs/common';
import {
  MAX_INT4,
  validationFailed,
  type FieldError,
} from '../common/api-errors';
import { readPagination } from '../cards/card-criteria';
import { badRequest, oneOf, rejectUnknownQuery } from '../common/query-params';
import { proposalNotFound } from './trade-proposal-errors';

// Lecture des routes `trade-proposals` (docs/api/trades-contract.md du frontend). Un champ de
// corps invalide donne un `{ field, code }` dans `errors` ; une requete invalide, un 400.

export const PROPOSAL_STATUSES = [
  'pending',
  'accepted',
  'rejected',
  'cancelled',
  'completed',
] as const;
export type ProposalStatusName = (typeof PROPOSAL_STATUSES)[number];
export type StoredProposalStatus = Exclude<ProposalStatusName, 'completed'>;
export const DIRECTIONS = ['incoming', 'outgoing'] as const;
export type Direction = (typeof DIRECTIONS)[number];

// `itemId: null` : un identifiant qui ne peut pas etre une possession (le mock du frontend
// le traite comme une possession absente : 409 OFFER_UNAVAILABLE, pas 400).
export interface OfferedItemInput {
  itemId: number | null;
  quantity: number;
}

export interface CreateProposalInput {
  offerId: string;
  quantity: number;
  offeredItems: OfferedItemInput[];
}

export interface ProposalsQuery {
  direction: Direction;
  status?: ProposalStatusName;
  page: number;
  pageSize: number;
}

type Body = Record<string, unknown>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: string) => UUID.test(value);

function bodyOf(value: unknown): Body {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw validationFailed('Body must be a JSON object', [
      { field: 'body', code: 'INVALID' },
    ]);
  }
  return value as Body;
}

function unknownFields(body: Body, allowed: readonly string[]): FieldError[] {
  return Object.keys(body)
    .filter((key) => !allowed.includes(key))
    .map((key) => ({ field: key, code: 'INVALID' }));
}

// Un entier positif sur 32 bits ; `REQUIRED` s'il manque.
function positiveInt(
  value: unknown,
  field: string,
  errors: FieldError[],
): number {
  let code: string | undefined;
  if (value === undefined || value === null) code = 'REQUIRED';
  else if (typeof value !== 'number' || !Number.isInteger(value)) {
    code = 'NOT_INTEGER';
  } else if (value <= 0) code = 'NOT_POSITIVE';
  else if (value > MAX_INT4) code = 'TOO_LARGE';
  if (code) errors.push({ field, code });
  return code ? 0 : (value as number);
}

// `itemId` est un texte opaque pour l'application ; en base c'est un entier.
function itemIdOf(value: unknown): number | null {
  const id =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+$/.test(value)
        ? Number(value)
        : Number.NaN;
  return Number.isSafeInteger(id) && id >= 1 && id <= MAX_INT4 ? id : null;
}

function isPositiveInt4(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_INT4
  );
}

// Facultatif ; chaque element est `{ itemId, quantity }`, quantite entiere positive, sans
// doublon d'`itemId`. Tout defaut donne `offeredItems: INVALID`, comme le mock.
function offeredItemsOf(value: unknown, errors: FieldError[]) {
  if (value === undefined || value === null) return [];
  const invalid = () => {
    errors.push({ field: 'offeredItems', code: 'INVALID' });
    return [];
  };
  if (!Array.isArray(value)) return invalid();
  const items: OfferedItemInput[] = [];
  const seen = new Set<string>();
  for (const raw of value as unknown[]) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return invalid();
    const { itemId, quantity } = raw as Body;
    const rawKey =
      typeof itemId === 'string' || typeof itemId === 'number'
        ? String(itemId).trim()
        : '';
    // Doublon juge sur l'entier lu ('01' et 1 sont le meme objet), sinon sur le texte.
    const parsed = itemIdOf(itemId);
    const key = parsed === null ? rawKey : String(parsed);
    if (!key || !isPositiveInt4(quantity) || seen.has(key)) return invalid();
    seen.add(key);
    items.push({ itemId: parsed, quantity });
  }
  return items;
}

@Injectable()
export class CreateProposalPipe implements PipeTransform<
  unknown,
  CreateProposalInput
> {
  transform(value: unknown): CreateProposalInput {
    const body = bodyOf(value);
    const errors = unknownFields(body, ['offerId', 'quantity', 'offeredItems']);
    // Un `offerId` qui n'est pas un UUID est une offre inconnue (404), jugee par le service.
    let offerId = '';
    if (body.offerId === undefined || body.offerId === null) {
      errors.push({ field: 'offerId', code: 'REQUIRED' });
    } else if (typeof body.offerId !== 'string') {
      errors.push({ field: 'offerId', code: 'INVALID' });
    } else offerId = body.offerId.trim().toLowerCase();
    const quantity = positiveInt(body.quantity, 'quantity', errors);
    const offeredItems = offeredItemsOf(body.offeredItems, errors);
    if (errors.length > 0) throw validationFailed('Validation failed', errors);
    return { offerId, quantity, offeredItems };
  }
}

@Injectable()
export class ExpectedRevisionPipe implements PipeTransform<unknown, number> {
  transform(value: unknown): number {
    const body = bodyOf(value);
    const errors = unknownFields(body, ['expectedRevision']);
    const revision = positiveInt(
      body.expectedRevision,
      'expectedRevision',
      errors,
    );
    if (errors.length > 0) throw validationFailed('Validation failed', errors);
    return revision;
  }
}

// Un identifiant qui n'est pas un UUID ne peut pas etre une proposition du compte : 404.
@Injectable()
export class ProposalIdPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (!isUuid(value)) throw proposalNotFound();
    return value.toLowerCase();
  }
}

// `GET /trade-proposals` : `direction` obligatoire (l'application l'envoie toujours), `status`
// facultatif ; une valeur inconnue est refusee, jamais ignoree.
@Injectable()
export class ProposalsQueryPipe implements PipeTransform<
  Record<string, unknown>,
  ProposalsQuery
> {
  transform(query: Record<string, unknown>): ProposalsQuery {
    rejectUnknownQuery(query, ['direction', 'status', 'page', 'pageSize']);
    if (query.direction === undefined) {
      throw badRequest('Query parameter direction is required');
    }
    return {
      direction: oneOf(query.direction, 'direction', DIRECTIONS),
      ...(query.status === undefined
        ? {}
        : { status: oneOf(query.status, 'status', PROPOSAL_STATUSES) }),
      ...readPagination(query),
    };
  }
}
