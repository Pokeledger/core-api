import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { createHash } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface AuthenticatedRequest extends Request {
  user?: { userId: string; role: string };
}

interface SessionRow {
  user_id: string;
  role: string;
}

@Injectable()
export class SessionAuthGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers.authorization;
    const match =
      typeof authorization === 'string'
        ? /^Bearer ([^\s]+)$/.exec(authorization)
        : null;
    if (!match) {
      throw new UnauthorizedException('A valid bearer session is required');
    }

    const tokenHash = createHash('sha256').update(match[1]).digest('hex');
    const sessions = await this.prisma.$queryRaw<SessionRow[]>(
      Prisma.sql`SELECT user_id, role
        FROM auth.sessions
        WHERE token_hash = ${tokenHash} AND expires_at > now()
        LIMIT 1`,
    );
    const session = sessions[0];
    if (!session) {
      throw new UnauthorizedException('Session is invalid or expired');
    }
    request.user = { userId: session.user_id, role: session.role };
    return true;
  }
}

@Injectable()
export class AdminRoleGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (request.user?.role !== 'admin') {
      throw new ForbiddenException('Administrator role required');
    }
    return true;
  }
}
