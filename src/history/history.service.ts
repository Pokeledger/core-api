import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  decodeCursor,
  encodeCursor,
  type HistoryPosition,
} from './history-cursor';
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
} as const satisfies Prisma.MovementEventInclude;

type MovementRow = Prisma.MovementEventGetPayload<{
  include: typeof WITH_CARD;
}>;
type ImportRow = Prisma.ImportEventGetPayload<object>;

// Une ligne de l'un ou l'autre flux, avec ce qu'il faut pour les ordonner.
type Row =
  { kind: 'movement'; row: MovementRow } | { kind: 'import'; row: ImportRow };

// Forme du contrat (docs/api/history.md, `HistoryEventDto` du frontend) : un champ sans
// valeur est absent, jamais null. `import` n'a ni carte, ni finition, ni variation ; `scanned`
// n'apparait que sur une acquisition.
function toEvent(entry: Row) {
  const base = {
    id: entry.row.id,
    type: entry.kind === 'import' ? 'import' : entry.row.type,
    occurredAt: entry.row.occurredAt.toISOString(),
  };
  if (entry.kind === 'import') return { ...base, summary: entry.row.summary };
  const row = entry.row;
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
    // P2A26E1-201 : le mode d'ajout n'a de sens que pour une acquisition.
    ...(row.type === 'acquisition' ? { scanned: row.scanned } : {}),
  };
}

@Injectable()
export class HistoryService {
  constructor(private readonly prisma: PrismaService) {}

  // RM-HIS-05 : UN flux, deux tables. Les mouvements (acquisition, retrait, correction) et
  // les imports confirmes prennent leur `id` dans la meme sequence, donc l'ordre (date, puis id)
  // est total. Chaque table donne ses `limit + 1` premieres lignes apres le curseur ; les
  // `limit` premieres de leur union sont forcement parmi elles. S'il en reste une de plus,
  // il y a une page suivante (et seulement alors).
  async list(userId: string, query: HistoryQuery) {
    const position = query.cursor ? decodeCursor(query.cursor) : undefined;
    const after = this.afterOf(position, query.order);
    const orderBy = [{ occurredAt: query.order }, { id: query.order }];
    const take = query.limit + 1;
    const [movements, imports] = await Promise.all([
      query.type === 'import'
        ? []
        : this.prisma.movementEvent.findMany({
            where: {
              userId,
              ...(query.type ? { type: query.type } : {}),
              ...after,
            },
            include: WITH_CARD,
            orderBy,
            take,
          }),
      query.type === undefined || query.type === 'import'
        ? this.prisma.importEvent.findMany({
            where: { userId, ...after },
            orderBy,
            take,
          })
        : [],
    ]);
    const sign = query.order === 'desc' ? -1 : 1;
    const merged: Row[] = [
      ...movements.map((row): Row => ({ kind: 'movement', row })),
      ...imports.map((row): Row => ({ kind: 'import', row })),
    ].sort(
      (a, b) =>
        sign *
        (a.row.occurredAt.getTime() - b.row.occurredAt.getTime() ||
          a.row.id - b.row.id),
    );
    const page = merged.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: page.map(toEvent),
      nextCursor:
        merged.length > query.limit && last
          ? encodeCursor({ occurredAt: last.row.occurredAt, id: last.row.id })
          : null,
    };
  }

  // Strictement apres la position du curseur, dans le sens de la requete.
  private afterOf(
    position: HistoryPosition | undefined,
    order: 'asc' | 'desc',
  ) {
    if (!position) return {};
    const side = order === 'desc' ? 'lt' : 'gt';
    return {
      OR: [
        { occurredAt: { [side]: position.occurredAt } },
        { occurredAt: position.occurredAt, id: { [side]: position.id } },
      ],
    };
  }
}
