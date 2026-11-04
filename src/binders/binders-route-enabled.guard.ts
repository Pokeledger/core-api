import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';

@Injectable()
export class BindersRouteEnabledGuard implements CanActivate {
  canActivate(): boolean {
    if (
      process.env.NODE_ENV !== 'development' ||
      process.env.ENABLE_UNPROTECTED_BINDERS_ROUTE !== 'true'
    ) {
      throw new NotFoundException();
    }
    return true;
  }
}
