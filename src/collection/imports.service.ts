import {
  BadRequestException,
  ConflictException,
  GoneException,
  NotFoundException,
  Injectable,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { CARD_WITH_SET, toCardView } from '../cards/card-view';
import { MAX_INT4, validationFailed } from '../common/api-errors';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  InvalidInventoryCsv,
  parseInventoryCsv,
  type InventoryImportRow,
} from './import-csv';

// P2A26E1-215 (rencontres 4 et 5) : un export de 100 000 lignes doit se réimporter.
// Une ligne d'export fait environ 100 octets et une ligne CollectHolo environ 160 ;
// 32 Mio laissent la marge pour les colonnes externes (notes, prix) sans que la
// limite en octets ne refuse un fichier avant la limite de lignes.
export const MAX_IMPORT_ROWS = 100_000;
export const MAX_IMPORT_BYTES = 32 * 1024 * 1024;
// Taille des lots de lecture (`IN`) et d'écriture : au plus 3 paramètres par ligne
// écrite, loin de la limite de 65 535 paramètres de PostgreSQL.
const LOOKUP_CHUNK = 5_000;
const WRITE_CHUNK = 5_000;
const PREVIEW_TTL_MS = 15 * 60_000;

function chunks<T>(values: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let offset = 0; offset < values.length; offset += size)
    result.push(values.slice(offset, offset + size));
  return result;
}

const invalidImport = (message: string) =>
  new BadRequestException({ code: 'INVALID_IMPORT', message });

function descriptiveKey(setName: string, number: string, name: string) {
  return JSON.stringify([
    setName.toLowerCase(),
    number.toLowerCase(),
    name.toLowerCase(),
  ]);
}

function rowIdentity(row: InventoryImportRow) {
  if (row.cardId || !row.setName || !row.number || !row.name) return null;
  return descriptiveKey(row.setName, row.number, row.name);
}

type PreviewRow = {
  card: { id: string; availableFinishes: string[] } | null;
  finish: 'normal' | 'holo' | 'reverse' | null;
  quantity: number | null;
  existingQuantity: number | null;
  resultingQuantity: number | null;
  status: string;
};
const staleImport = () =>
  new ConflictException({
    code: 'IMPORT_PREVIEW_STALE',
    message: 'Inventory or card changed; request a new preview',
  });

@Injectable()
export class ImportsService {
  constructor(private readonly prisma: PrismaService) {}

  async confirm(userId: string, importId: string, body: unknown) {
    const revision =
      body && typeof body === 'object' && !Array.isArray(body)
        ? (body as Record<string, unknown>).previewRevision
        : undefined;
    if (
      !Number.isSafeInteger(revision) ||
      (revision as number) < 1 ||
      Object.keys(body as object).some((key) => key !== 'previewRevision')
    ) {
      throw validationFailed('Expected a positive previewRevision only', [
        { field: 'previewRevision', code: 'INVALID_REVISION' },
      ]);
    }
    // Serializable transactions protect absent possessions too. Retry serialization
    // conflicts so simultaneous confirmations of one batch return its stored result.
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT id FROM collection.inventory_imports WHERE id = ${importId}::uuid AND "userId" = ${userId}::uuid FOR UPDATE`;
            const batch = await tx.inventoryImport.findFirst({
              where: { id: importId, userId },
            });
            if (!batch)
              throw new NotFoundException({
                code: 'IMPORT_NOT_FOUND',
                message: 'Import not found',
              });
            if (batch.revision !== revision) throw staleImport();
            // A completed batch remains replayable after its preview expiry.
            if (batch.result !== null) return batch.result;
            if (batch.expiresAt.getTime() <= Date.now()) {
              throw new GoneException({
                code: 'IMPORT_PREVIEW_EXPIRED',
                message: 'Request a new preview',
              });
            }
            const snapshot = batch.snapshot as unknown as {
              rows: PreviewRow[];
            };
            const groups = new Map<
              string,
              {
                cardId: string;
                finish: NonNullable<PreviewRow['finish']>;
                quantity: number;
                existing: number;
                resulting: number;
              }
            >();
            for (const row of snapshot.rows) {
              if (
                row.status !== 'recognized' ||
                !row.card ||
                !row.finish ||
                !row.quantity
              )
                continue;
              const key = JSON.stringify([row.card.id, row.finish]);
              const group = groups.get(key) ?? {
                cardId: row.card.id,
                finish: row.finish,
                quantity: 0,
                existing: row.existingQuantity!,
                resulting: row.resultingQuantity!,
              };
              group.quantity += row.quantity;
              groups.set(key, group);
            }
            const summary = {
              copiesAdded: 0,
              cardsCreated: 0,
              cardsUpdated: 0,
              unrecognized: snapshot.rows.filter(
                (row) => row.status !== 'recognized',
              ).length,
            };
            // Stable order reduces deadlocks between different batches.
            const sorted = [...groups]
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([, group]) => group);
            // P2A26E1-215: read and write by chunks instead of 3 to 4 queries per
            // card/finish, so 100 000 rows fit in the transaction timeout.
            const cardIds = [...new Set(sorted.map((group) => group.cardId))];
            const finishes = new Map<string, string[]>();
            for (const ids of chunks(cardIds, LOOKUP_CHUNK)) {
              const cards = await tx.card.findMany({
                where: {
                  id: { in: ids },
                  OR: [{ ownerId: null }, { ownerId: userId }],
                },
                include: CARD_WITH_SET,
              });
              for (const card of cards)
                finishes.set(card.id, toCardView(card).availableFinishes);
            }
            const items = new Map<string, { id: number; quantity: number }>();
            for (const ids of chunks(cardIds, LOOKUP_CHUNK)) {
              const owned = await tx.item.findMany({
                where: { userId, cardId: { in: ids } },
                select: {
                  id: true,
                  cardId: true,
                  finish: true,
                  quantity: true,
                },
              });
              for (const item of owned)
                items.set(JSON.stringify([item.cardId, item.finish]), item);
            }
            const updates: {
              id: number;
              existing: number;
              quantity: number;
            }[] = [];
            const creates: Prisma.ItemCreateManyInput[] = [];
            for (const group of sorted) {
              if (!finishes.get(group.cardId)?.includes(group.finish))
                throw staleImport();
              const item = items.get(
                JSON.stringify([group.cardId, group.finish]),
              );
              if (
                (item?.quantity ?? 0) !== group.existing ||
                group.existing + group.quantity !== group.resulting ||
                group.resulting > MAX_INT4
              )
                throw staleImport();
              if (item)
                updates.push({
                  id: item.id,
                  existing: group.existing,
                  quantity: group.quantity,
                });
              else
                creates.push({
                  userId,
                  cardId: group.cardId,
                  finish: group.finish,
                  quantity: group.quantity,
                });
              summary.copiesAdded += group.quantity;
            }
            for (const chunk of chunks(updates, WRITE_CHUNK)) {
              // The quantity guard keeps the former updateMany semantics: a row
              // changed since the read fails the whole import (409).
              const changed = await tx.$executeRaw`UPDATE collection.items AS i
                SET quantity = i.quantity + v.added
                FROM (VALUES ${Prisma.join(
                  chunk.map(
                    (update) =>
                      Prisma.sql`(${update.id}::int, ${update.existing}::int, ${update.quantity}::int)`,
                  ),
                )}) AS v(id, expected, added)
                WHERE i.id = v.id AND i."userId" = ${userId}::uuid AND i.quantity = v.expected`;
              if (changed !== chunk.length) throw staleImport();
            }
            for (const chunk of chunks(creates, WRITE_CHUNK))
              await tx.item.createMany({ data: chunk });
            summary.cardsUpdated = updates.length;
            summary.cardsCreated = creates.length;
            const result = { id: importId, status: 'completed', summary };
            await tx.inventoryImport.update({
              where: { id: importId },
              data: { result },
            });
            // Empty/rejected-only batches have no effective mutation and no event.
            if (summary.copiesAdded > 0)
              await tx.importEvent.create({
                data: { userId, importId, summary },
              });
            return result;
          },
          { isolationLevel: 'Serializable', maxWait: 10_000, timeout: 60_000 },
        );
      } catch (error) {
        const { code, meta } = error as {
          code?: string;
          meta?: {
            code?: string;
            driverAdapterError?: { cause?: { originalCode?: string } };
          };
        };
        // Raw SELECT FOR UPDATE reports PostgreSQL's serialization/deadlock
        // SQLSTATE through P2010, whereas Prisma model writes use P2034.
        const retryable =
          code === 'P2034' ||
          (code === 'P2010' &&
            ['40001', '40P01'].includes(
              meta?.code ?? meta?.driverAdapterError?.cause?.originalCode ?? '',
            ));
        if (retryable && attempt < 3) continue;
        if (retryable || code === 'P2002') throw staleImport();
        throw error;
      }
    }
  }

  async preview(userId: string, format: unknown, file?: Buffer) {
    if (format !== 'pokeledger_csv_v1') {
      throw new UnsupportedMediaTypeException({
        code: 'UNSUPPORTED_IMPORT_FORMAT',
        message: 'Expected pokeledger_csv_v1',
      });
    }
    if (!file?.length) throw invalidImport('A CSV file is required');
    if (file.length > MAX_IMPORT_BYTES) {
      throw new PayloadTooLargeException({
        code: 'IMPORT_TOO_LARGE',
        message: `CSV must be at most ${MAX_IMPORT_BYTES / 1024 / 1024} MiB`,
      });
    }
    let source: string;
    try {
      source = new TextDecoder('utf-8', { fatal: true }).decode(file);
    } catch {
      throw invalidImport('Expected UTF-8 CSV');
    }
    if (source.includes('\0')) throw invalidImport('Invalid CSV character');

    let input: InventoryImportRow[];
    try {
      input = parseInventoryCsv(source);
    } catch (error) {
      if (error instanceof InvalidInventoryCsv)
        throw invalidImport(error.message);
      throw error;
    }
    if (input.length > MAX_IMPORT_ROWS) {
      throw new PayloadTooLargeException({
        code: 'IMPORT_TOO_LARGE',
        message: `CSV must contain at most ${MAX_IMPORT_ROWS} data rows`,
      });
    }

    const ids = new Set<string>();
    const descriptions = new Map<string, Prisma.CardWhereInput>();
    for (const row of input) {
      if (row.reasonCode) continue;
      if (row.cardId) ids.add(row.cardId);
      const key = rowIdentity(row);
      if (key && row.setName && row.number && row.name) {
        descriptions.set(key, {
          ownerId: null,
          set: { name: { equals: row.setName, mode: 'insensitive' } },
          collectionNumber: { equals: row.number, mode: 'insensitive' },
          name: { equals: row.name, mode: 'insensitive' },
        });
      }
    }

    // Identifiers (the export's case) are read by large `IN` chunks; descriptive
    // matches stay in OR chunks of 200 (case-insensitive comparisons).
    const criteria: Prisma.CardWhereInput[][] = [
      ...chunks([...ids], LOOKUP_CHUNK).map((chunk) => [{ id: { in: chunk } }]),
      ...chunks([...descriptions.values()], 200),
    ];
    const cards = [];
    for (const or of criteria) {
      cards.push(
        ...(await this.prisma.card.findMany({
          where: {
            AND: [{ OR: [{ ownerId: null }, { ownerId: userId }] }, { OR: or }],
          },
          include: CARD_WITH_SET,
        })),
      );
    }
    const byId = new Map(
      cards.map((card) => [
        card.id,
        {
          ...toCardView(card),
          isSecret: card.isSecret,
        },
      ]),
    );
    const byDescription = new Map<string, Set<string>>();
    for (const card of cards) {
      if (card.ownerId !== null || !card.set?.name || !card.collectionNumber)
        continue;
      const key = descriptiveKey(
        card.set.name,
        card.collectionNumber,
        card.name,
      );
      const matches = byDescription.get(key) ?? new Set<string>();
      matches.add(card.id);
      byDescription.set(key, matches);
    }

    const rows = input.map((row) => {
      const key = rowIdentity(row);
      const matches = key ? byDescription.get(key) : undefined;
      const id = row.cardId ?? (matches?.size === 1 ? [...matches][0] : null);
      const card = id ? (byId.get(id) ?? null) : null;
      const reasonCode =
        row.reasonCode ??
        (!card
          ? matches && matches.size > 1
            ? 'AMBIGUOUS_CARD'
            : 'CARD_NOT_FOUND'
          : row.finish && !card.availableFinishes.includes(row.finish)
            ? 'FINISH_UNAVAILABLE'
            : null);
      const status = !reasonCode
        ? 'recognized'
        : reasonCode === 'CARD_NOT_FOUND' || reasonCode === 'AMBIGUOUS_CARD'
          ? 'unrecognized'
          : 'invalid';
      return {
        line: row.line,
        card: row.reasonCode ? null : card,
        finish: row.finish,
        quantity: row.quantity,
        existingQuantity: null as number | null,
        resultingQuantity: null as number | null,
        status,
        reasonCode: reasonCode as typeof reasonCode | 'QUANTITY_OVERFLOW',
      };
    });

    const groups = new Map<
      string,
      {
        cardId: string;
        finish: NonNullable<InventoryImportRow['finish']>;
        quantity: number;
        rows: typeof rows;
      }
    >();
    for (const row of rows) {
      if (
        row.status !== 'recognized' ||
        !row.card ||
        !row.finish ||
        row.quantity === null
      )
        continue;
      const key = JSON.stringify([row.card.id, row.finish]);
      const group = groups.get(key) ?? {
        cardId: row.card.id,
        finish: row.finish,
        quantity: 0,
        rows: [],
      };
      group.quantity += row.quantity;
      group.rows.push(row);
      groups.set(key, group);
    }

    const groupCardIds = [
      ...new Set([...groups.values()].map(({ cardId }) => cardId)),
    ];
    const existing = new Map<string, number>();
    for (const chunk of chunks(groupCardIds, LOOKUP_CHUNK)) {
      const items = await this.prisma.item.findMany({
        where: { userId, cardId: { in: chunk } },
        select: { cardId: true, finish: true, quantity: true },
      });
      for (const item of items) {
        existing.set(JSON.stringify([item.cardId, item.finish]), item.quantity);
      }
    }

    let copiesToAdd = 0;
    for (const [key, group] of groups) {
      const quantity = existing.get(key) ?? 0;
      const resultingQuantity = quantity + group.quantity;
      for (const row of group.rows) {
        row.existingQuantity = quantity;
        if (resultingQuantity > MAX_INT4) {
          row.status = 'invalid';
          row.reasonCode = 'QUANTITY_OVERFLOW';
        } else {
          row.resultingQuantity = resultingQuantity;
        }
      }
      if (resultingQuantity <= MAX_INT4) copiesToAdd += group.quantity;
    }

    const summary = {
      validRows: rows.filter((row) => row.status === 'recognized').length,
      unrecognized: rows.filter((row) => row.status === 'unrecognized').length,
      invalidRows: rows.filter((row) => row.status === 'invalid').length,
      copiesToAdd,
    };
    const expiresAt = new Date(Date.now() + PREVIEW_TTL_MS);
    // The snapshot keeps only what confirm() reads (PreviewRow): storing the full
    // card view of 100 000 rows would multiply the JSONB size for nothing.
    const snapshotRows: PreviewRow[] = rows.map((row) => ({
      card: row.card
        ? { id: row.card.id, availableFinishes: row.card.availableFinishes }
        : null,
      finish: row.finish,
      quantity: row.quantity,
      existingQuantity: row.existingQuantity,
      resultingQuantity: row.resultingQuantity,
      status: row.status,
    }));
    const preview = await this.prisma.inventoryImport.create({
      data: {
        userId,
        expiresAt,
        snapshot: { rows: snapshotRows, summary } as Prisma.InputJsonValue,
      },
      select: { id: true, revision: true },
    });
    return { ...preview, expiresAt, rows, summary };
  }
}
