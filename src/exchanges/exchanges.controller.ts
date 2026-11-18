import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { CurrentSession, SessionGuard, type AuthenticatedSession } from '../auth-guard';
import { ExchangesService } from './exchanges.service';

@Controller('exchanges/proposals')
@UseGuards(SessionGuard)
export class ExchangesController {
  constructor(private readonly exchanges: ExchangesService) {}

  @Get(':proposalId/contacts')
  getContacts(
    @Param('proposalId') proposalId: string,
    @CurrentSession() session: AuthenticatedSession,
  ) {
    return this.exchanges.getProposalContacts(proposalId, session.userId);
  }
}
