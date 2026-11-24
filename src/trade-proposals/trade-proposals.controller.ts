import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  CurrentSession,
  SessionGuard,
  type AuthenticatedSession,
} from '../auth-guard';
import {
  CreateProposalPipe,
  ExpectedRevisionPipe,
  ProposalIdPipe,
  ProposalsQueryPipe,
  type CreateProposalInput,
  type ProposalsQuery,
} from './trade-proposal-input.pipes';
import { TradeProposalsService } from './trade-proposals.service';

// Les propositions d'echange (P2A26E1-166 a 169) : `trade-proposals` du frontend. Seuls le
// demandeur et le proprietaire y ont acces ; aucune route ne modifie un stock.
@Controller('trade-proposals')
@UseGuards(SessionGuard)
export class TradeProposalsController {
  constructor(private readonly proposals: TradeProposalsService) {}

  @Post()
  create(
    @CurrentSession() session: AuthenticatedSession,
    @Body(CreateProposalPipe) input: CreateProposalInput,
  ) {
    return this.proposals.create(session, input);
  }

  @Get()
  list(
    @CurrentSession() session: AuthenticatedSession,
    @Query(ProposalsQueryPipe) query: ProposalsQuery,
  ) {
    return this.proposals.list(session.userId, query);
  }

  @Get(':id')
  findById(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id', ProposalIdPipe) id: string,
  ) {
    return this.proposals.findById(session.userId, id);
  }

  @Get(':id/contact')
  contact(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id', ProposalIdPipe) id: string,
  ) {
    return this.proposals.contact(session.userId, id);
  }

  @Post(':id/accept')
  @HttpCode(200)
  accept(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id', ProposalIdPipe) id: string,
    @Body(ExpectedRevisionPipe) expectedRevision: number,
  ) {
    return this.proposals.transition(
      session.userId,
      id,
      'accept',
      expectedRevision,
    );
  }

  @Post(':id/reject')
  @HttpCode(200)
  reject(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id', ProposalIdPipe) id: string,
    @Body(ExpectedRevisionPipe) expectedRevision: number,
  ) {
    return this.proposals.transition(
      session.userId,
      id,
      'reject',
      expectedRevision,
    );
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id', ProposalIdPipe) id: string,
    @Body(ExpectedRevisionPipe) expectedRevision: number,
  ) {
    return this.proposals.transition(
      session.userId,
      id,
      'cancel',
      expectedRevision,
    );
  }

  // Confirmer l'echange physique (P2A26E1-198) : accepted -> completed, par l'un des deux.
  @Post(':id/complete')
  @HttpCode(200)
  complete(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id', ProposalIdPipe) id: string,
    @Body(ExpectedRevisionPipe) expectedRevision: number,
  ) {
    return this.proposals.transition(
      session.userId,
      id,
      'complete',
      expectedRevision,
    );
  }
}
