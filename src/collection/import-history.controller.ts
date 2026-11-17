import {
  BadRequestException,
  Controller,
  Get,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  CurrentSession,
  SessionGuard,
  type AuthenticatedSession,
} from '../auth-guard';
import { PrismaService } from '../prisma/prisma.service';
import { badRequest } from '../common/query-params';
import { MAX_INT4 } from '../common/api-errors';

// Import history only; the other mutation families remain a separate task.
@Controller('history/events')
@UseGuards(SessionGuard)
export class ImportHistoryController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(
    @CurrentSession() session: AuthenticatedSession,
    @Query() query: Record<string, unknown>,
  ) {
    if (
      Object.keys(query).some(
        (key) => !['type', 'order', 'limit', 'cursor'].includes(key),
      ) ||
      (query.type !== undefined && query.type !== 'import') ||
      (query.order !== undefined &&
        !['asc', 'desc'].includes(query.order as string)) ||
      (query.limit !== undefined &&
        (typeof query.limit !== 'string' ||
          !/^[1-9]\d*$/.test(query.limit) ||
          Number(query.limit) > 50))
    ) {
      throw badRequest('Expected type=import, order=asc|desc, limit=1..50');
    }
    const order = query.order === 'asc' ? 'asc' : 'desc';
    const limit = Number(query.limit ?? 20);
    let last: { id: number; date: string } | undefined;
    if (query.cursor !== undefined) {
      try {
        if (typeof query.cursor !== 'string' || !query.cursor)
          throw new Error();
        const decoded = JSON.parse(
          Buffer.from(query.cursor, 'base64url').toString(),
        ) as { id: number; date: string; order: string; userId: string };
        if (
          !Number.isSafeInteger(decoded.id) ||
          decoded.id < 1 ||
          decoded.id > MAX_INT4 ||
          typeof decoded.date !== 'string' ||
          !Number.isFinite(Date.parse(decoded.date)) ||
          new Date(decoded.date).toISOString() !== decoded.date ||
          decoded.order !== order ||
          decoded.userId !== session.userId
        )
          throw new Error();
        last = decoded;
      } catch {
        throw new BadRequestException({
          code: 'INVALID_CURSOR',
          message: 'Invalid import history cursor',
        });
      }
    }
    const compare = order === 'asc' ? 'gt' : 'lt';
    const rows = await this.prisma.importEvent.findMany({
      where: {
        userId: session.userId,
        ...(last
          ? {
              OR: [
                { occurredAt: { [compare]: new Date(last.date) } },
                { occurredAt: new Date(last.date), id: { [compare]: last.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ occurredAt: order }, { id: order }],
      take: limit + 1,
    });
    const items = rows.slice(0, limit).map((row) => ({
      id: row.id,
      type: 'import',
      occurredAt: row.occurredAt.toISOString(),
      summary: row.summary,
    }));
    const tail = items.at(-1);
    return {
      items,
      nextCursor:
        rows.length > limit && tail
          ? Buffer.from(
              JSON.stringify({
                id: tail.id,
                date: tail.occurredAt,
                order,
                userId: session.userId,
              }),
            ).toString('base64url')
          : null,
    };
  }
}
