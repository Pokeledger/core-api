import { Injectable, type PipeTransform } from '@nestjs/common';
import {
  MAX_INT4,
  validationFailed,
  type FieldError,
} from '../common/api-errors';
import { MAX_NAME_LENGTH, readPagination } from '../cards/card-criteria';
import {
  badRequest,
  integerOf,
  oneOf,
  rejectUnknownQuery,
  textOf,
} from '../common/query-params';
import { FINISHES, type FinishName } from '../collection/finish';
import { offerNotFound } from './trade-offer-errors';

// Lecture des routes `trade-offers` (docs/api/trades-contract.md du frontend). Un champ de
// corps invalide donne un `{ field, code }` dans `errors` ; une requete invalide, un 400.

export interface CreateOfferInput {
  itemId: number;
  quantity: number;
}

export interface ChangeOfferInput {
  quantity: number;
  expectedRevision: number;
}

// Filtres de `GET /trade-offers`, tous facultatifs et combines par ET (`OfferQuery` du
// frontend). `matchesMyWishlist=false` n'est pas un filtre.
export interface OffersQuery {
  page: number;
  pageSize: number;
  cardId?: string;
  setId?: string;
  name?: string;
  rarity?: string;
  finish?: FinishName;
  nationalPokedexNumber?: number;
  ownerId?: string;
  matchesMyWishlist?: boolean;
}

type Body = Record<string, unknown>;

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

// `itemId` est un identifiant texte opaque pour l'application ; en base c'est un entier.
function itemIdOf(value: unknown, errors: FieldError[]): number {
  const id =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+$/.test(value)
        ? Number(value)
        : Number.NaN;
  if (value === undefined || value === null) {
    errors.push({ field: 'itemId', code: 'REQUIRED' });
    return 0;
  }
  if (!Number.isSafeInteger(id) || id < 1 || id > MAX_INT4) {
    errors.push({ field: 'itemId', code: 'INVALID' });
    return 0;
  }
  return id;
}

function failIfAny(errors: FieldError[]): void {
  if (errors.length > 0) throw validationFailed('Validation failed', errors);
}

@Injectable()
export class CreateOfferPipe implements PipeTransform<
  unknown,
  CreateOfferInput
> {
  transform(value: unknown): CreateOfferInput {
    const body = bodyOf(value);
    const errors = unknownFields(body, ['itemId', 'quantity']);
    const itemId = itemIdOf(body.itemId, errors);
    const quantity = positiveInt(body.quantity, 'quantity', errors);
    failIfAny(errors);
    return { itemId, quantity };
  }
}

@Injectable()
export class ChangeOfferPipe implements PipeTransform<
  unknown,
  ChangeOfferInput
> {
  transform(value: unknown): ChangeOfferInput {
    const body = bodyOf(value);
    const errors = unknownFields(body, ['quantity', 'expectedRevision']);
    const quantity = positiveInt(body.quantity, 'quantity', errors);
    const expectedRevision = positiveInt(
      body.expectedRevision,
      'expectedRevision',
      errors,
    );
    failIfAny(errors);
    return { quantity, expectedRevision };
  }
}

// Un identifiant qui n'est pas un UUID ne peut pas etre une offre du compte : 404, comme une
// offre inconnue, et non une erreur de base de donnees.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class OfferIdPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (!UUID.test(value)) throw offerNotFound();
    return value.toLowerCase();
  }
}

// `DELETE /trade-offers/{id}?expectedRevision=` : la revision lue est obligatoire.
@Injectable()
export class WithdrawQueryPipe implements PipeTransform<
  Record<string, unknown>,
  number
> {
  transform(query: Record<string, unknown>): number {
    rejectUnknownQuery(query, ['expectedRevision']);
    return integerOf(query.expectedRevision, 'expectedRevision', 1, MAX_INT4);
  }
}

// `GET /trade-offers` : page, taille de page et filtres. Une valeur de filtre invalide est un
// 400 (jamais ignoree) ; un identifiant de proprietaire qui n'est pas un UUID aussi, car aucun
// compte ne peut le porter.
@Injectable()
export class OffersQueryPipe implements PipeTransform<
  Record<string, unknown>,
  OffersQuery
> {
  transform(query: Record<string, unknown>): OffersQuery {
    rejectUnknownQuery(query, [
      'page',
      'pageSize',
      'cardId',
      'setId',
      'name',
      'rarity',
      'finish',
      'nationalPokedexNumber',
      'ownerId',
      'matchesMyWishlist',
    ]);
    const has = (name: string) => query[name] !== undefined;
    const ownerId = has('ownerId')
      ? textOf(query.ownerId, 'ownerId', 100).toLowerCase()
      : undefined;
    if (ownerId !== undefined && !UUID.test(ownerId)) {
      throw badRequest('Query parameter ownerId must be a profile identifier');
    }
    return {
      ...readPagination(query),
      ...(has('cardId') ? { cardId: textOf(query.cardId, 'cardId') } : {}),
      ...(has('setId') ? { setId: textOf(query.setId, 'setId') } : {}),
      ...(has('name')
        ? { name: textOf(query.name, 'name', MAX_NAME_LENGTH) }
        : {}),
      ...(has('rarity') ? { rarity: textOf(query.rarity, 'rarity') } : {}),
      ...(has('finish')
        ? { finish: oneOf(query.finish, 'finish', FINISHES) }
        : {}),
      ...(has('nationalPokedexNumber')
        ? {
            nationalPokedexNumber: integerOf(
              query.nationalPokedexNumber,
              'nationalPokedexNumber',
              1,
              MAX_INT4,
            ),
          }
        : {}),
      ...(ownerId === undefined ? {} : { ownerId }),
      ...(has('matchesMyWishlist') &&
      oneOf(query.matchesMyWishlist, 'matchesMyWishlist', ['true', 'false']) ===
        'true'
        ? { matchesMyWishlist: true }
        : {}),
    };
  }
}
