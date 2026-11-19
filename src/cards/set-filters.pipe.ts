import { Injectable, PipeTransform } from '@nestjs/common';
import { oneOf, rejectUnknownQuery, textOf } from '../common/query-params';
import { MAX_NAME_LENGTH } from './card-criteria';

export const SET_SORTS = ['release_date_desc', 'name_asc'] as const;
export type SetSort = (typeof SET_SORTS)[number];

export interface SetFilters {
  name?: string;
  sort: SetSort;
}

// `GET /sets` : filtre `name` (sous-chaine sans casse) et `sort`. Sans `sort`, les
// extensions les plus recentes viennent d'abord (le defaut de l'application).
@Injectable()
export class SetFiltersPipe implements PipeTransform<
  Record<string, unknown>,
  SetFilters
> {
  transform(query: Record<string, unknown>): SetFilters {
    rejectUnknownQuery(query, ['name', 'sort']);
    return {
      ...(query.name === undefined
        ? {}
        : { name: textOf(query.name, 'name', MAX_NAME_LENGTH) }),
      sort:
        query.sort === undefined
          ? 'release_date_desc'
          : oneOf(query.sort, 'sort', SET_SORTS),
    };
  }
}
