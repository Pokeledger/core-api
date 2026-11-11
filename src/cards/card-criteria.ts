import type { Prisma } from '../generated/prisma/client';
import { badRequest, integerOf, oneOf, textOf } from '../common/query-params';

// Criteres de recherche d'une CARTE, communs au catalogue (`GET /cards`) et a
// l'inventaire (`GET /collection/items`) : une seule lecture de la requete et
// une seule condition de base de donnees pour les deux routes.

export interface CardCriteria {
  name?: string;
  setId?: string;
  supertype?: string;
  rarity?: string;
  number?: string;
  pokedex?: number;
  secret?: boolean;
}

export const CARD_CRITERIA_NAMES = [
  'name',
  'setId',
  'supertype',
  'rarity',
  'number',
  'pokedex',
  'secret',
] as const;

export interface Pagination {
  page: number;
  pageSize: number;
}

export const PAGINATION_NAMES = ['page', 'pageSize'] as const;
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;
// Plus grand entier 32 bits (int4 PostgreSQL) : `skip` et `pokedexNumbers`
// ne peuvent pas aller au-dela, sinon la requete echoue (500 au lieu de 400).
const MAX_INT4 = 2_147_483_647;

export function readCardCriteria(query: Record<string, unknown>): CardCriteria {
  const has = (name: string) => query[name] !== undefined;
  return {
    ...(has('name') ? { name: textOf(query.name, 'name') } : {}),
    ...(has('setId') ? { setId: textOf(query.setId, 'setId') } : {}),
    ...(has('supertype')
      ? { supertype: textOf(query.supertype, 'supertype') }
      : {}),
    ...(has('rarity') ? { rarity: textOf(query.rarity, 'rarity') } : {}),
    ...(has('number') ? { number: textOf(query.number, 'number') } : {}),
    ...(has('pokedex')
      ? { pokedex: integerOf(query.pokedex, 'pokedex', 1, MAX_INT4) }
      : {}),
    ...(has('secret')
      ? { secret: oneOf(query.secret, 'secret', ['true', 'false']) === 'true' }
      : {}),
  };
}

export function readPagination(query: Record<string, unknown>): Pagination {
  const has = (name: string) => query[name] !== undefined;
  const page = has('page') ? integerOf(query.page, 'page', 1) : 1;
  const pageSize = has('pageSize')
    ? integerOf(query.pageSize, 'pageSize', 1, MAX_PAGE_SIZE)
    : DEFAULT_PAGE_SIZE;
  if ((page - 1) * pageSize > MAX_INT4) {
    throw badRequest('Page offset is too large');
  }
  return { page, pageSize };
}

// Prisma traduit `equals` et `contains` + `insensitive` en ILIKE (`$1` ou
// `'%' || $1 || '%'`) sans proteger `%`, `_` ni `\` : sans cet echappement,
// `setId=%` ou `name=%` correspondraient a toutes les cartes.
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

const sameText = (value: string) => ({
  equals: escapeLike(value),
  mode: 'insensitive' as const,
});

export function buildCardWhere(criteria: CardCriteria): Prisma.CardWhereInput {
  return {
    ...(criteria.name === undefined
      ? {}
      : { name: { contains: escapeLike(criteria.name), mode: 'insensitive' } }),
    ...(criteria.setId === undefined
      ? {}
      : { setId: sameText(criteria.setId) }),
    ...(criteria.supertype === undefined
      ? {}
      : { supertype: sameText(criteria.supertype) }),
    ...(criteria.rarity === undefined
      ? {}
      : { rarity: sameText(criteria.rarity) }),
    ...(criteria.number === undefined
      ? {}
      : { collectionNumber: sameText(criteria.number) }),
    ...(criteria.pokedex === undefined
      ? {}
      : { pokedexNumbers: { has: criteria.pokedex } }),
    // RM-CAT-05 : une carte `null` (inconnue) n'est pas comptee comme secrete.
    ...(criteria.secret === true ? { isSecret: true } : {}),
    ...(criteria.secret === false
      ? { OR: [{ isSecret: false }, { isSecret: null }] }
      : {}),
  };
}
