import { Controller, Get, Header, UseGuards } from '@nestjs/common';
import {
  CurrentSession,
  SessionGuard,
  type AuthenticatedSession,
} from '../auth-guard';
import { ValuationService } from './valuation.service';

// Estimation privee de la collection (docs/api/valuation-contract.md du frontend).
@Controller('collection/valuation')
@UseGuards(SessionGuard)
export class ValuationController {
  constructor(private readonly valuationService: ValuationService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  get(@CurrentSession() session: AuthenticatedSession) {
    return this.valuationService.estimate(session.userId);
  }
}
