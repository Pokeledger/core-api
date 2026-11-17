import { Injectable, type PipeTransform } from '@nestjs/common';
import { FINISHES, type FinishName } from '../collection/finish';
import { oneOf, rejectUnknownQuery, textOf } from '../common/query-params';

// `GET /collection/statistics?setId=&rarity=&finish=` (docs/api/collection-tools-contract.md
// du frontend) : trois filtres facultatifs, combines (ET). Une valeur presente mais
// vide, repetee ou invalide, et un parametre inconnu, sont refuses (400).

// `setId=personal` : les cartes personnelles (locales), qui n'ont aucune extension.
export const PERSONAL_SET = 'personal';
// Meme limite que la recherche par nom des cartes.
export const MAX_FILTER_LENGTH = 100;

export interface StatisticsFilters {
  setId?: string;
  rarity?: string;
  finish?: FinishName;
}

const STATISTICS_QUERY_NAMES = ['setId', 'rarity', 'finish'] as const;

@Injectable()
export class StatisticsQueryPipe implements PipeTransform<
  Record<string, unknown>,
  StatisticsFilters
> {
  transform(query: Record<string, unknown>): StatisticsFilters {
    rejectUnknownQuery(query, STATISTICS_QUERY_NAMES);
    return {
      ...(query.setId === undefined
        ? {}
        : { setId: textOf(query.setId, 'setId', MAX_FILTER_LENGTH) }),
      ...(query.rarity === undefined
        ? {}
        : { rarity: textOf(query.rarity, 'rarity', MAX_FILTER_LENGTH) }),
      ...(query.finish === undefined
        ? {}
        : { finish: oneOf(query.finish, 'finish', FINISHES) }),
    };
  }
}
