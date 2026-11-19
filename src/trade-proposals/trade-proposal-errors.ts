import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { validationFailed } from '../common/api-errors';

// Erreurs des propositions d'echange, au format commun `{ statusCode, code, message }` ; les
// codes sont ceux que lit l'application (`TradeRepositoryImpl.refusal()` du frontend : tout
// 404 est « introuvable », `VALIDATION_FAILED`, `OFFER_UNAVAILABLE`, `REVISION_CONFLICT`,
// `INVALID_TRANSITION` et `CONTACT_NOT_AVAILABLE`).

// Inconnue ou d'un autre compte : l'existence d'une proposition n'est pas revelee.
export const proposalNotFound = () =>
  new NotFoundException({
    code: 'PROPOSAL_NOT_FOUND',
    message: 'Proposal not found',
  });

export const invalidTransition = () =>
  new ConflictException({
    code: 'INVALID_TRANSITION',
    message: 'This transition is not allowed in the current state',
  });

export const revisionConflict = () =>
  new ConflictException({
    code: 'REVISION_CONFLICT',
    message: 'The proposal was changed meanwhile; read it again',
  });

export const contactNotAvailable = () =>
  new ForbiddenException({
    code: 'CONTACT_NOT_AVAILABLE',
    message: 'Contact is only shared once the proposal is accepted',
  });

// Comme le mock du frontend : `400 VALIDATION_FAILED` avec `offerId: OWN_OFFER`.
export const ownOffer = () =>
  validationFailed('You cannot propose on your own offer', [
    { field: 'offerId', code: 'OWN_OFFER' },
  ]);
