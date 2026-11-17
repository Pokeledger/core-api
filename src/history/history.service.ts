import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { decodeCursor, encodeCursor } from './history-cursor';
import type { HistoryQuery } from './history-query';

const WITH_CARD = {
  card: {
    select: {
      id: true,
      name: true,
      collectionNumber: true,
      set: { select: { name: true } },
    },
  },
} as const satisfies Prisma.HistoryEventInclude;

type EventRow = Prisma.HistoryEventGetPayload<{ include: typeof WITH_CARD }>;

// Forme du contrat (docs/api/history.md, `HistoryEventDto` du frontend) : un champ sans
// valeur est absent, jamais null. `import` n'a ni carte, ni finition, ni variation.
function toEvent(row: EventRow) {
  const base = {
    id: row.id,
    type: row.type,
    occurredAt: row.occurredAt.toISOString(),
  };
  if (row.type === 'import') {
    return { ...base, ...(row.summary ? { summary: row.summary } : {}) };
  }
  return {
    ...base,
    ...(row.card
      ? {
          card: {
            id: row.card.id,
            name: row.card.name,
            ...(row.card.set?.name ? { setName: row.card.set.name } : {}),
            ...(row.card.collectionNumber
              ? { number: row.card.collectionNumber }
              : {}),
          },
        }
      : {}),
    ...(row.finish ? { finish: row.finish } : {}),
    ...(row.previousFinish ? { previousFinish: row.previousFinish } : {}),
    ...(row.quantityDelta === null ? {} : { quantityDelta: row.quantityDelta }),
  };
}

@Injectable()
export class HistoryService {
  constructor(private readonly prisma: PrismaService) {}

  // RM-HIS-05 : ordre total (date, puis id) et lecture par curseur. On lit une ligne de
  // plus que `limit` : s'il y en a une, il y a une page suivante (et seulement alors).
  async list(userId: string, query: HistoryQuery) {
    const where = this.whereOf(userId, query);
    const rows = await this.prisma.historyEvent.findMany({
      where,
      include: WITH_CARD,
      orderBy: [{ occurredAt: query.order }, { id: query.order }],
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: page.map(toEvent),
      nextCursor:
        rows.length > query.limit && last
          ? encodeCursor({ occurredAt: last.occurredAt, id: last.id })
          : null,
    };
  }

  private whereOf(
    userId: string,
    { type, cursor, order }: HistoryQuery,
  ): Prisma.HistoryEventWhereInput {
    const after = order === 'desc' ? 'lt' : 'gt';
    const position = cursor ? decodeCursor(cursor) : undefined;
    return {
      userId,
      ...(type ? { type } : {}),
      ...(position
        ? {
            OR: [
              { occurredAt: { [after]: position.occurredAt } },
              {
                occurredAt: position.occurredAt,
                id: { [after]: position.id },
              },
            ],
          }
        : {}),
    };
  }
}
