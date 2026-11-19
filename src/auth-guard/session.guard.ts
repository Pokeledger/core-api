import {
  CanActivate,
  ExecutionContext,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { FirstCallProfile } from './first-call-profile';
import { ROLES_KEY } from './roles.decorator';
import type { AuthenticatedSession, Role } from './session';
import { SessionLookup } from './session-lookup';
import { bearerToken, hashToken } from './token';

// Mêmes corps d'erreur que le reste de l'API : statusCode, code, message.
const unauthorized = () =>
  new HttpException(
    {
      statusCode: 401,
      code: 'UNAUTHORIZED',
      message: 'Authentication required.',
    },
    401,
  );
const forbidden = () =>
  new HttpException(
    { statusCode: 403, code: 'FORBIDDEN', message: 'Insufficient role.' },
    403,
  );

// Garde de session : valide le token auprès de la table de sessions d'Auth, sans appeler Auth.
// Une seule réponse 401 pour un token absent, malformé, inconnu, expiré ou supprimé.
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly lookup: SessionLookup,
    private readonly reflector: Reflector,
    private readonly firstCall: FirstCallProfile,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<Request & { session?: AuthenticatedSession }>();

    const token = bearerToken(request.headers.authorization);
    if (!token) {
      throw unauthorized();
    }
    const session = await this.lookup.find(hashToken(token));
    if (!session) {
      throw unauthorized();
    }
    // Tout compte authentifie a un profil, meme s'il n'a encore ouvert aucun ecran social.
    await this.firstCall.ensureOnce(session);

    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (roles && !roles.includes(session.role)) {
      throw forbidden();
    }

    request.session = session;
    return true;
  }
}
