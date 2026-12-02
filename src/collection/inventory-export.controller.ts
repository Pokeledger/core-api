import { Controller, Get, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import {
  CurrentSession,
  SessionGuard,
  type AuthenticatedSession,
} from '../auth-guard';
import { PrismaService } from '../prisma/prisma.service';
import { badRequest } from '../common/query-params';

export const INVENTORY_CSV_HEADER =
  'pokeledger_card_id,finish,quantity,set_name,number,name,variant,language,game';
const escapeCsv = (text: string) =>
  /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;

@Controller('collection/export')
@UseGuards(SessionGuard)
export class InventoryExportController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async export(
    @CurrentSession() session: AuthenticatedSession,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ) {
    if (Object.keys(query).length)
      throw badRequest('Export does not accept filters');
    const items = await this.prisma.item.findMany({
      where: { userId: session.userId },
      // Only the exported columns: at 100 000 possessions (P2A26E1-215) the full
      // card and set rows would be loaded for nothing.
      select: {
        cardId: true,
        finish: true,
        quantity: true,
        card: {
          select: {
            name: true,
            collectionNumber: true,
            set: { select: { name: true } },
          },
        },
      },
      orderBy: [{ cardId: 'asc' }, { finish: 'asc' }],
    });
    const lines = items.map((item) =>
      [
        item.cardId,
        item.finish,
        String(item.quantity),
        item.card.set?.name ?? '',
        item.card.collectionNumber ?? '',
        item.card.name,
        '',
        '',
        '',
      ]
        .map(escapeCsv)
        .join(','),
    );
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader(
      'Content-Disposition',
      'attachment; filename="pokeledger-inventory.csv"',
    );
    response.setHeader('Cache-Control', 'private, no-store');
    response.send([INVENTORY_CSV_HEADER, ...lines].join('\r\n') + '\r\n');
  }
}
