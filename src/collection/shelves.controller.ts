import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  CurrentSession,
  SessionGuard,
  type AuthenticatedSession,
} from '../auth-guard';
import {
  SetsFiltersPipe,
  SummaryFiltersPipe,
  type SetsFilters,
  type SummaryFilters,
} from './shelf-filters.pipe';
import { ShelvesService } from './shelves.service';

// Les vues agrégées de « Mon inventaire » (docs/api/inventory.md) : une ligne par extension
// et les totaux de l'ensemble filtré, pour qu'Android n'agrège pas toutes les pages. Chaque
// requête est filtrée par l'utilisateur de la session, jamais par un id client (RM-SEC-02).
@Controller('collection')
@UseGuards(SessionGuard)
export class ShelvesController {
  constructor(private readonly shelvesService: ShelvesService) {}

  @Get('sets')
  listSets(
    @CurrentSession() session: AuthenticatedSession,
    @Query(SetsFiltersPipe) filters: SetsFilters,
  ) {
    return this.shelvesService.listSets(session.userId, filters);
  }

  @Get('summary')
  summary(
    @CurrentSession() session: AuthenticatedSession,
    @Query(SummaryFiltersPipe) filters: SummaryFilters,
  ) {
    return this.shelvesService.summary(session.userId, filters);
  }
}
