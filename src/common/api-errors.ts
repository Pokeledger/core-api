import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';

// Erreurs au format commun `{ statusCode, code, message, errors? }` : l'application
// Android lit `code` et, pour un `400`, les `errors` par champ (docs/api/inventory.md).

export interface FieldError {
  field: string;
  code: string;
}

export const MAX_INT4 = 2_147_483_647;

export const validationFailed = (message: string, errors: FieldError[]) =>
  new BadRequestException({ code: 'VALIDATION_FAILED', message, errors });

export const cardNotFound = (message = 'Card not found') =>
  new NotFoundException({ code: 'CARD_NOT_FOUND', message });

export const itemNotFound = () =>
  new NotFoundException({ code: 'ITEM_NOT_FOUND', message: 'Item not found' });

export const quantityOverflow = () =>
  new ConflictException({
    code: 'QUANTITY_OVERFLOW',
    message: `The total quantity would exceed ${MAX_INT4}`,
  });

export const goalNotFound = () =>
  new NotFoundException({ code: 'GOAL_NOT_FOUND', message: 'Goal not found' });
