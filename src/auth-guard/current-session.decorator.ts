import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthenticatedSession } from './session';

// @CurrentSession() dans un contrôleur : la session posée par le garde. C'est `userId` qui
// doit filtrer chaque requête de données privées (RM-SEC-02), jamais un identifiant venu du client.
export const CurrentSession = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedSession =>
    context
      .switchToHttp()
      .getRequest<Request & { session: AuthenticatedSession }>().session,
);
