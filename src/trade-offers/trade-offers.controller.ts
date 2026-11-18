import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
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
  ChangeOfferPipe,
  CreateOfferPipe,
  OfferIdPipe,
  OffersQueryPipe,
  WithdrawQueryPipe,
  type ChangeOfferInput,
  type CreateOfferInput,
  type OffersQuery,
} from './trade-offer-input.pipes';
import { TradeOffersService } from './trade-offers.service';

// Les cartes declarees disponibles a l'echange (P2A26E1-163) : le cote proprietaire de
// `trade-offers` du frontend. Les offres des autres comptes arrivent avec P2A26E1-164.
@Controller('trade-offers')
@UseGuards(SessionGuard)
export class TradeOffersController {
  constructor(private readonly tradeOffers: TradeOffersService) {}

  @Post()
  create(
    @CurrentSession() session: AuthenticatedSession,
    @Body(CreateOfferPipe) input: CreateOfferInput,
  ) {
    return this.tradeOffers.create(session.userId, input);
  }

  @Get()
  list(
    @CurrentSession() session: AuthenticatedSession,
    @Query(OffersQueryPipe) query: OffersQuery & { ownerId?: string },
  ) {
    return this.tradeOffers.list(session.userId, query);
  }

  @Get(':id')
  findById(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id', OfferIdPipe) id: string,
  ) {
    return this.tradeOffers.findById(session.userId, id);
  }

  @Patch(':id')
  change(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id', OfferIdPipe) id: string,
    @Body(ChangeOfferPipe) input: ChangeOfferInput,
  ) {
    return this.tradeOffers.change(session.userId, id, input);
  }

  @Delete(':id')
  withdraw(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id', OfferIdPipe) id: string,
    @Query(WithdrawQueryPipe) expectedRevision: number,
  ) {
    return this.tradeOffers.withdraw(session.userId, id, expectedRevision);
  }
}
