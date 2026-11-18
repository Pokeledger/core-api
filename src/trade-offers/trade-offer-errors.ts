import { ConflictException, NotFoundException } from '@nestjs/common';

// Erreurs des offres d'echange, au format commun `{ statusCode, code, message }` ; les codes
// sont ceux que lit l'application (docs/api/trades-contract.md du frontend).

export const offerNotFound = () =>
  new NotFoundException({
    code: 'OFFER_NOT_FOUND',
    message: 'Offer not found',
  });

// Quantite superieure au stock relu, offre deja active pour la possession, ou offre retiree.
export const offerUnavailable = () =>
  new ConflictException({
    code: 'OFFER_UNAVAILABLE',
    message: 'Offer is not available',
  });

export const revisionConflict = () =>
  new ConflictException({
    code: 'REVISION_CONFLICT',
    message: 'The offer was changed meanwhile; read it again',
  });
