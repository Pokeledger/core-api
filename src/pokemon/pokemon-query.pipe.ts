import { Injectable, type PipeTransform } from '@nestjs/common';
import { MAX_INT4 } from '../common/api-errors';
import { integerOf, rejectUnknownQuery, textOf } from '../common/query-params';

// `GET /pokemon?name=&nationalPokedexNumber=` (docs/api/inventory.md du frontend) :
// deux filtres facultatifs, combines (ET). Une valeur presente mais invalide, vide ou
// repetee, et un parametre inconnu, sont refuses (400) au lieu d'etre ignores.

export interface PokemonQuery {
  name?: string;
  nationalPokedexNumber?: number;
}

const POKEMON_QUERY_NAMES = ['name', 'nationalPokedexNumber'] as const;
// Meme limite que la recherche par nom des cartes (`MAX_NAME_LENGTH`).
export const MAX_POKEMON_NAME_LENGTH = 100;

@Injectable()
export class PokemonQueryPipe implements PipeTransform<
  Record<string, unknown>,
  PokemonQuery
> {
  transform(query: Record<string, unknown>): PokemonQuery {
    rejectUnknownQuery(query, POKEMON_QUERY_NAMES);
    return {
      ...(query.name === undefined
        ? {}
        : { name: textOf(query.name, 'name', MAX_POKEMON_NAME_LENGTH) }),
      ...(query.nationalPokedexNumber === undefined
        ? {}
        : {
            nationalPokedexNumber: integerOf(
              query.nationalPokedexNumber,
              'nationalPokedexNumber',
              1,
              MAX_INT4,
            ),
          }),
    };
  }
}
