import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { cardNotFound } from '../common/api-errors';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CARD_WITH_SET,
  toCatalogCardView,
  type CatalogCardView,
} from './card-view';
import { orderCards, type CardSort } from './card-order';
import { CatalogVerifier } from '../collection/catalog-verifier';
import type { FinishName } from '../collection/finish';
import {
  buildCardWhere,
  DEFAULT_PAGE_SIZE,
  type CardCriteria,
  type Pagination,
} from './card-criteria';
import { rarityRank } from './rarity-rank';

export interface CardFilters extends CardCriteria, Partial<Pagination> {
  type?: string;
  finish?: FinishName;
  sort?: CardSort;
  collectorNumber?: string;
  pokedexNumber?: number;
}

interface CardMatchInput {
  name?: string;
  collectorNumber?: string;
  pokedexNumber?: number;
}

export interface CardPage {
  items: CatalogCardView[];
  page: number;
  pageSize: number;
  total: number;
}

// RM-INV-03 / A18 : la finition est offerte sauf si le fournisseur dit `false`
// (comme `availableFinishesOf` dans card-view.ts).
const FINISH_COLUMN = {
  normal: 'hasNormal',
  holo: 'hasHolo',
  reverse: 'hasReverse',
} as const;

function finishCondition(finish: FinishName): Prisma.CardWhereInput {
  const column = FINISH_COLUMN[finish];
  return { OR: [{ [column]: true }, { [column]: null }] };
}

@Injectable()
export class CardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly verifier: CatalogVerifier,
  ) {}

  async listRarities(): Promise<{ items: { name: string; rank: number }[] }> {
    const rows = await this.prisma.card.groupBy({
      by: ['rarity'],
      where: { ownerId: null, status: 'active', rarity: { not: null } },
      orderBy: { rarity: 'asc' },
    });
    const items = new Map<string, { name: string; rank: number }>();
    for (const { rarity } of rows) {
      // Le filtre exact retire les espaces externes et refuse les valeurs vides.
      if (!rarity || rarity !== rarity.trim()) continue;
      const key = rarity.toLowerCase();
      if (!items.has(key))
        items.set(key, { name: rarity, rank: rarityRank(rarity) });
    }
    return {
      items: [...items.values()].sort(
        (a, b) => a.rank - b.rank || a.name.localeCompare(b.name, 'en'),
      ),
    };
  }

  async match(
    userId: string,
    input: CardMatchInput,
    pagination: Pagination,
  ): Promise<CardPage> {
    const { page, pageSize } = pagination;
    if (
      !input.name &&
      !input.collectorNumber &&
      input.pokedexNumber === undefined
    ) {
      return { items: [], page, pageSize, total: 0 };
    }

    const [number, printedTotal] = input.collectorNumber
      ? input.collectorNumber
          .split('/')
          .map((part) => part.replace(/^0+(?=\d)/, ''))
      : [];
    const offset = (page - 1) * pageSize;
    const pattern = number === undefined ? null : `^0*${number}(/[0-9]+)?$`;
    const [result] = await this.prisma.$queryRaw<
      { ids: string[]; total: bigint }[]
    >`
      WITH params AS (
        SELECT ${input.name ?? null}::text AS name,
          ${input.pokedexNumber ?? null}::integer AS dex,
          ${pattern}::text AS number_pattern,
          ${printedTotal ?? null}::text AS printed_total
      ),
      scored AS (
        SELECT c.id, c.name, p.name AS query_name,
          COALESCE(p.dex = ANY(c.pokedex_numbers), false) AS dex_match,
          COALESCE(c.collection_number ~ p.number_pattern, false) AS number_match,
          COALESCE(strpos(lower(c.name), lower(p.name)) > 0, false) AS name_match,
          COALESCE(lower(c.name) = lower(p.name), false) AS exact_name,
          COALESCE(
            c.collection_number ~ p.number_pattern
            AND strpos(c.collection_number, '/') > 0
            AND COALESCE(NULLIF(ltrim(split_part(c.collection_number, '/', 2), '0'), ''), '0') = p.printed_total,
            false
          ) AS fraction_match,
          COALESCE(
            c.collection_number ~ p.number_pattern
            AND strpos(c.collection_number, '/') = 0
            AND s.total::text = p.printed_total,
            false
          ) AS set_match
        FROM catalog.cards c
        CROSS JOIN params p
        LEFT JOIN catalog.sets s ON s.id = c."setId"
        WHERE c.status = 'active'
          AND (c.owner_id IS NULL OR c.owner_id = ${userId})
      ),
      matching AS (
        SELECT * FROM scored WHERE dex_match OR number_match OR name_match
      ),
      ranked AS (
        SELECT m.*,
          CASE WHEN m.query_name IS NULL THEN 0
          ELSE 2.0 * (
            SELECT count(*) FROM (
              SELECT unnest(grams.card_grams)
              INTERSECT
              SELECT unnest(grams.query_grams)
            ) shared
          ) / NULLIF(cardinality(grams.card_grams) + cardinality(grams.query_grams), 0)
          END AS name_similarity
        FROM matching m
        CROSS JOIN LATERAL (
          SELECT
            ARRAY(SELECT DISTINCT substr(lower(m.name), i, 2)
              FROM generate_series(1, greatest(length(m.name) - 1, 1)) i) AS card_grams,
            ARRAY(SELECT DISTINCT substr(lower(m.query_name), i, 2)
              FROM generate_series(1, greatest(length(m.query_name) - 1, 1)) i) AS query_grams
        ) grams
      )
      SELECT (SELECT count(*) FROM matching) AS total,
        ARRAY(
          SELECT id FROM ranked
          ORDER BY (name_match AND number_match) DESC,
            number_match DESC, exact_name DESC, name_similarity DESC NULLS LAST,
            fraction_match DESC, set_match DESC, dex_match DESC, id COLLATE "C"
          LIMIT ${pageSize} OFFSET ${offset}
        ) AS ids
    `;
    const { ids } = result;
    const rows = ids.length
      ? await this.prisma.card.findMany({
          where: {
            id: { in: ids },
            status: 'active',
            OR: [{ ownerId: null }, { ownerId: userId }],
          },
          include: CARD_WITH_SET,
        })
      : [];
    const cardsById = new Map(rows.map((card) => [card.id, card]));
    const items = ids.flatMap((id) => {
      const card = cardsById.get(id);
      return card ? [toCatalogCardView(card)] : [];
    });
    return { items, page, pageSize, total: Number(result.total) };
  }

  // Page du catalogue au format du contrat Android : `{ items, page, pageSize, total }`.
  // Recherche précise (setId + name + number, page 1) sans résultat : Core demande à
  // catalog-sync de vérifier la carte chez Cardex, puis refait la recherche une fois.
  async findAll(userId: string, filters: CardFilters = {}): Promise<CardPage> {
    const result = await this.search(userId, filters);
    const { setId, name, number } = filters;
    if (
      result.total !== 0 ||
      result.page !== 1 ||
      filters.collectorNumber !== undefined ||
      filters.pokedexNumber !== undefined ||
      !setId ||
      !name ||
      !number
    ) {
      return result;
    }
    // Réseau, 3 s au plus (voir CatalogVerifier).
    const verdict = await this.verifier.verifyCardByCriteria({
      setId,
      name,
      number,
    });
    if (verdict.status === 'unavailable') {
      throw new ServiceUnavailableException(
        'Catalog verification is unavailable',
      );
    }
    return verdict.status === 'found'
      ? this.search(userId, filters)
      : result;
  }

  private async search(
    userId: string,
    filters: CardFilters,
  ): Promise<CardPage> {
    if (
      filters.collectorNumber !== undefined ||
      filters.pokedexNumber !== undefined
    ) {
      return this.match(userId, filters, {
        page: filters.page ?? 1,
        pageSize: filters.pageSize ?? DEFAULT_PAGE_SIZE,
      });
    }
    const visible: Prisma.CardWhereInput = {
      OR: [{ ownerId: null }, { ownerId: userId }],
    };
    const number = filters.number;
    const numericNumber = number !== undefined && /^\d+$/.test(number)
      ? number.replace(/^0+(?=\d)/, '')
      : undefined;
    const criteria = buildCardWhere({
      ...filters,
      number: numericNumber === undefined ? number : undefined,
    });
    if (numericNumber !== undefined) {
      criteria.collectionNumber = { endsWith: numericNumber };
    }
    // `AND` : `secret=false` et la finition utilisent chacun un `OR`.
    const conditions: Prisma.CardWhereInput[] = [
      visible,
      ...(Object.keys(criteria).length === 0 ? [] : [criteria]),
      ...(filters.finish === undefined
        ? []
        : [finishCondition(filters.finish)]),
    ];
    const where: Prisma.CardWhereInput =
      conditions.length === 1 ? visible : { AND: conditions };
    const page = filters.page ?? 1;
    const pageSize = filters.pageSize ?? DEFAULT_PAGE_SIZE;
    const skip = (page - 1) * pageSize;

    // Le numero de collection se trie comme un nombre ("2" avant "10") : la base ne
    // renvoie que les colonnes utiles a l'ordre et a `type`, l'ordre se fait ici, puis
    // on ne charge en entier que la page demandee. `type` (type d'energie) est compare
    // sans casse sur un tableau, donc filtre ici aussi.
    const type = filters.type?.toLowerCase();
    const candidates = await this.prisma.card.findMany({
      where,
      select: {
        id: true,
        name: true,
        setId: true,
        collectionNumber: true,
        types: true,
      },
    });
    const matching = orderCards(
      type === undefined && numericNumber === undefined
        ? candidates
        : candidates.filter(
            (card) =>
              (numericNumber === undefined ||
                card.collectionNumber?.replace(/^0+(?=\d)/, '') === numericNumber) &&
              (type === undefined ||
                card.types.some((cardType) => cardType.toLowerCase() === type)),
          ),
      filters.sort,
    );
    const pageIds = matching.slice(skip, skip + pageSize).map(({ id }) => id);
    const rows =
      pageIds.length === 0
        ? []
        : await this.prisma.card.findMany({
            where: { id: { in: pageIds } },
            include: CARD_WITH_SET,
          });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return {
      items: pageIds.flatMap((id) => {
        const row = byId.get(id);
        return row ? [toCatalogCardView(row)] : [];
      }),
      page,
      pageSize,
      total: matching.length,
    };
  }

  async findById(userId: string, id: string): Promise<CatalogCardView> {
    if (!id.trim() || id === '.' || id === '..') {
      throw new BadRequestException('Invalid card ID');
    }

    const card = await this.prisma.card.findUnique({
      where: { id, OR: [{ ownerId: null }, { ownerId: userId }] },
      include: CARD_WITH_SET,
    });
    if (!card) throw cardNotFound();
    return toCatalogCardView(card);
  }
}
