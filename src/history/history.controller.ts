import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  CurrentSession,
  SessionGuard,
  type AuthenticatedSession,
} from '../auth-guard';
import { HistoryQueryPipe, type HistoryQuery } from './history-query';
import { HistoryService } from './history.service';

// Lecture seule (RM-HIS-06) : aucune route d'ecriture, de restauration ni de suppression.
// L'utilisateur vient de la session, jamais de l'URL.
@Controller('history/events')
@UseGuards(SessionGuard)
export class HistoryController {
  constructor(private readonly historyService: HistoryService) {}

  @Get()
  list(
    @CurrentSession() session: AuthenticatedSession,
    @Query(HistoryQueryPipe) query: HistoryQuery,
  ) {
    return this.historyService.list(session.userId, query);
  }
}
