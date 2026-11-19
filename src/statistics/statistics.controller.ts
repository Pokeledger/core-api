import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  CurrentSession,
  SessionGuard,
  type AuthenticatedSession,
} from '../auth-guard';
import {
  StatisticsQueryPipe,
  type StatisticsFilters,
} from './statistics-query.pipe';
import { StatisticsService } from './statistics.service';

// Statistiques privees de la collection, sans pagination : tout l'ensemble filtre
// (docs/api/collection-tools-contract.md du frontend).
@Controller('collection/statistics')
@UseGuards(SessionGuard)
export class StatisticsController {
  constructor(private readonly statisticsService: StatisticsService) {}

  @Get()
  get(
    @CurrentSession() session: AuthenticatedSession,
    @Query(StatisticsQueryPipe) filters: StatisticsFilters,
  ) {
    return this.statisticsService.get(session.userId, filters);
  }
}
