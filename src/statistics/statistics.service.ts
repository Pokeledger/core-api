import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PERSONAL_SET, type StatisticsFilters } from './statistics-query.pipe';
import {
  toStatistics,
  type CollectionStatistics,
  type RarityRow,
  type SetRow,
} from './statistics-view';

@Injectable()
export class StatisticsService {
  constructor(private readonly prisma: PrismaService) {}

  // Les statistiques de la collection de l'utilisateur, sur tout l'ensemble filtre
  // (docs/api/collection-tools-contract.md du frontend). Une collection vide donne des
  // zeros (RM-STA-04). L'utilisateur vient de la session, jamais de la requete.
  async get(
    userId: string,
    filters: StatisticsFilters,
  ): Promise<CollectionStatistics> {
    const setId = filters.setId ?? null;
    const rarity = filters.rarity ?? null;
    const finish = filters.finish ?? null;
    const personal = setId === PERSONAL_SET;

    // Un seul passage sur les possessions : par rarete, avec leurs exemplaires, cartes
    // distinctes, references (carte + finition) et doubles (au-dela du premier
    // exemplaire, par carte ET finition, RM-INV-05).
    const rarityRows = await this.prisma.$queryRaw<RarityRow[]>`
      SELECT c.rarity,
             SUM(i.quantity)::bigint AS copies,
             COUNT(DISTINCT i."cardId")::bigint AS distinct_cards,
             COUNT(*)::bigint AS "references",
             SUM(GREATEST(i.quantity - 1, 0))::bigint AS duplicates
      FROM collection.items i
      JOIN catalog.cards c ON c.id = i."cardId"
      WHERE i."userId" = ${userId}::uuid
        AND (${finish}::text IS NULL OR i.finish::text = ${finish})
        AND (${rarity}::text IS NULL OR lower(c.rarity) = lower(${rarity}))
        AND (
          ${setId}::text IS NULL
          OR (${personal} AND c.owner_id IS NOT NULL)
          OR (NOT ${personal} AND c."setId" = ${setId})
        )
      GROUP BY c.rarity`;

    // Progression par extension (RM-STA-03) : cartes DISTINCTES possedees sur les cartes
    // actives du catalogue officiel de l'extension, base et secretes separees ; les
    // cartes locales n'y entrent jamais, et une carte retiree du catalogue ne compte pas.
    // Une extension ne paraît que si le filtre laisse au moins une de ses cartes possedees.
    const setRows = personal
      ? []
      : await this.prisma.$queryRaw<SetRow[]>`
          WITH owned AS (
            SELECT DISTINCT c.id, c."setId",
                   COALESCE(c.is_secret, false) AS secret
            FROM collection.items i
            JOIN catalog.cards c ON c.id = i."cardId"
            WHERE i."userId" = ${userId}::uuid
              AND c.owner_id IS NULL
              AND c."setId" IS NOT NULL
              AND c.status = 'active'
              AND (${finish}::text IS NULL OR i.finish::text = ${finish})
              AND (${rarity}::text IS NULL OR lower(c.rarity) = lower(${rarity}))
              AND (${setId}::text IS NULL OR c."setId" = ${setId})
          ),
          owned_by_set AS (
            SELECT "setId",
                   COUNT(*) FILTER (WHERE NOT secret) AS base_done,
                   COUNT(*) FILTER (WHERE secret) AS secret_done
            FROM owned
            GROUP BY "setId"
          ),
          totals AS (
            SELECT c."setId",
                   COUNT(*) FILTER (WHERE NOT COALESCE(c.is_secret, false)) AS base_total,
                   COUNT(*) FILTER (WHERE COALESCE(c.is_secret, false)) AS secret_total
            FROM catalog.cards c
            WHERE c."setId" IN (SELECT "setId" FROM owned_by_set)
              AND c.owner_id IS NULL
              AND c.status = 'active'
            GROUP BY c."setId"
          )
          SELECT s.id AS set_id, s.name AS set_name,
                 o.base_done, t.base_total, o.secret_done, t.secret_total
          FROM owned_by_set o
          JOIN totals t ON t."setId" = o."setId"
          JOIN catalog.sets s ON s.id = o."setId"
          ORDER BY lower(s.name), s.id`;

    return toStatistics(rarityRows, setRows);
  }
}
