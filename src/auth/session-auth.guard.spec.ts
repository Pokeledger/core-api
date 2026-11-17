import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import {
  AdminRoleGuard,
  AuthenticatedRequest,
  SessionAuthGuard,
} from './session-auth.guard';

describe('SessionAuthGuard', () => {
  const queryRaw = jest.fn();
  const prisma = { $queryRaw: queryRaw } as unknown as PrismaService;
  const guard = new SessionAuthGuard(prisma);

  function context(request: AuthenticatedRequest): ExecutionContext {
    return {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
  }

  beforeEach(() => {
    queryRaw.mockReset();
  });

  it('hashes a bearer token and loads only its active session', async () => {
    queryRaw.mockResolvedValue([{ user_id: 'user-1', role: 'admin' }]);
    const request = {
      headers: { authorization: 'Bearer opaque-token' },
    } as AuthenticatedRequest;

    await expect(guard.canActivate(context(request))).resolves.toBe(true);
    expect(request.user).toEqual({ userId: 'user-1', role: 'admin' });
    expect(queryRaw.mock.calls[0][0].values).toContain(
      createHash('sha256').update('opaque-token').digest('hex'),
    );
    expect(queryRaw.mock.calls[0][0].sql).toContain('auth.sessions');
  });

  it.each([undefined, 'Basic token', 'Bearer two tokens'])(
    'rejects malformed or missing authorization headers',
    async (authorization) => {
      const request = {
        headers: { authorization },
      } as AuthenticatedRequest;
      await expect(guard.canActivate(context(request))).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(queryRaw).not.toHaveBeenCalled();
    },
  );

  it('rejects unknown and expired sessions', async () => {
    queryRaw.mockResolvedValue([]);
    const request = {
      headers: { authorization: 'Bearer expired-token' },
    } as AuthenticatedRequest;
    await expect(guard.canActivate(context(request))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});

describe('AdminRoleGuard', () => {
  const guard = new AdminRoleGuard();
  const context = (request: AuthenticatedRequest) =>
    ({
      switchToHttp: () => ({ getRequest: () => request }),
    }) as unknown as ExecutionContext;

  it('permits admins but refuses user and unauthenticated requests', () => {
    expect(
      guard.canActivate(
        context({ user: { userId: '1', role: 'admin' } } as AuthenticatedRequest),
      ),
    ).toBe(true);
    expect(() =>
      guard.canActivate(
        context({ user: { userId: '1', role: 'user' } } as AuthenticatedRequest),
      ),
    ).toThrow();
    expect(() =>
      guard.canActivate({ switchToHttp: () => ({ getRequest: () => ({}) }) } as unknown as ExecutionContext),
    ).toThrow();
  });
});
