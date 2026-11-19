import { ConflictException, NotFoundException } from '@nestjs/common';

// Erreurs des amis et des profils, au format commun `{ statusCode, code, message }` ; les codes
// sont ceux que lit l'application (docs/api/trades-contract.md et social-contract.md du frontend).

export const profileNotFound = () =>
  new NotFoundException({
    code: 'PROFILE_NOT_FOUND',
    message: 'Profile not found',
  });

export const friendRequestNotFound = () =>
  new NotFoundException({
    code: 'FRIEND_REQUEST_NOT_FOUND',
    message: 'Friend request not found',
  });

export const friendNotFound = () =>
  new NotFoundException({
    code: 'FRIEND_NOT_FOUND',
    message: 'Friend not found',
  });

// Deja amis, ou une demande en attente existe dans un sens ou dans l'autre.
export const friendRequestAlreadyExists = () =>
  new ConflictException({
    code: 'FRIEND_REQUEST_ALREADY_EXISTS',
    message: 'You are already friends or a request is already pending',
  });

// Demande deja acceptee ou refusee.
export const invalidTransition = () =>
  new ConflictException({
    code: 'INVALID_TRANSITION',
    message: 'The friend request was already answered',
  });
