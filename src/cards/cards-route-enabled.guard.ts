import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';

@Injectable()
export class CardsRouteEnabledGuard implements CanActivate {
  canActivate(): boolean {
    if (
      process.env.NODE_ENV !== 'development' ||
      process.env.ENABLE_UNPROTECTED_CARDS_ROUTE !== 'true'
    ) {
      throw new NotFoundException();
    }
    return true;
  }
}
