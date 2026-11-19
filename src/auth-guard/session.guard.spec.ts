import { ExecutionContext, HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from './roles.decorator';
import type { AuthenticatedSession } from './session';
import { SessionGuard } from './session.guard';
import { SessionLookup } from './session-lookup';
import { hashToken } from './token';

const TOKEN = 'valid-token-0123456789';

class FakeSessionLookup extends SessionLookup {
  constructor(private readonly sessions: Map<string, AuthenticatedSession>) {
    super();
  }

  find(tokenHash: string): Promise<AuthenticatedSession | null> {
    return Promise.resolve(this.sessions.get(tokenHash) ?? null);
  }
}

function contextFor(
  headers: Record<string, string>,
  request: Record<string, unknown> = {},
): ExecutionContext {
  const req = Object.assign(request, { headers });
  return {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => 'handler',
    getClass: () => 'class',
  } as unknown as ExecutionContext;
}

const firstCall = { ensureOnce: jest.fn().mockResolvedValue(undefined) };

function guardWith(
  session?: AuthenticatedSession,
  requiredRoles?: string[],
): SessionGuard {
  const sessions = new Map<string, AuthenticatedSession>();
  if (session) sessions.set(hashToken(TOKEN), session);
  const reflector = {
    getAllAndOverride: (key: string) =>
      key === ROLES_KEY ? requiredRoles : undefined,
  } as unknown as Reflector;
  return new SessionGuard(
    new FakeSessionLookup(sessions),
    reflector,
    firstCall,
  );
}

async function statusOf(promise: Promise<unknown>): Promise<number> {
  try {
    await promise;
    return 200;
  } catch (error) {
    return (error as HttpException).getStatus();
  }
}

describe('SessionGuard', () => {
  const session: AuthenticatedSession = {
    userId: 'user-1',
    username: 'Trainer',
    role: 'user',
  };

  it('puts the session on the request when the token is valid', async () => {
    const request: { session?: AuthenticatedSession } = {};
    const context = contextFor({ authorization: `Bearer ${TOKEN}` }, request);

    await expect(guardWith(session).canActivate(context)).resolves.toBe(true);

    expect(request.session).toEqual(session);
  });

  it('answers 401 when the authorization header is missing', async () => {
    const context = contextFor({});

    expect(await statusOf(guardWith(session).canActivate(context))).toBe(401);
  });

  it('answers 401 when the token is unknown', async () => {
    const context = contextFor({
      authorization: 'Bearer other-token-0123456789',
    });

    expect(await statusOf(guardWith(session).canActivate(context))).toBe(401);
  });

  it('answers the same 401 body for a missing and an unknown token', async () => {
    const missing = contextFor({});
    const unknown = contextFor({
      authorization: 'Bearer other-token-0123456789',
    });
    const bodyOf = async (context: ExecutionContext) => {
      try {
        await guardWith(session).canActivate(context);
      } catch (error) {
        return (error as HttpException).getResponse();
      }
    };

    expect(await bodyOf(missing)).toEqual(await bodyOf(unknown));
  });

  it('answers 403 when the role is not allowed', async () => {
    const context = contextFor({ authorization: `Bearer ${TOKEN}` });

    expect(
      await statusOf(guardWith(session, ['admin']).canActivate(context)),
    ).toBe(403);
  });

  it('lets an admin through an admin-only route', async () => {
    const admin: AuthenticatedSession = {
      userId: 'admin-1',
      username: 'Admin',
      role: 'admin',
    };
    const context = contextFor({ authorization: `Bearer ${TOKEN}` });

    await expect(
      guardWith(admin, ['admin']).canActivate(context),
    ).resolves.toBe(true);
  });

  describe('profile of the account', () => {
    beforeEach(() => firstCall.ensureOnce.mockClear());

    it('is created from the session once the token is valid', async () => {
      const context = contextFor({ authorization: `Bearer ${TOKEN}` });

      await guardWith(session).canActivate(context);

      expect(firstCall.ensureOnce).toHaveBeenCalledWith(session);
    });

    it('is created even when the role is then refused', async () => {
      const context = contextFor({ authorization: `Bearer ${TOKEN}` });

      await statusOf(guardWith(session, ['admin']).canActivate(context));

      expect(firstCall.ensureOnce).toHaveBeenCalledWith(session);
    });

    it('is not created without a valid token', async () => {
      await statusOf(guardWith(session).canActivate(contextFor({})));
      await statusOf(
        guardWith(session).canActivate(
          contextFor({ authorization: 'Bearer other-token-0123456789' }),
        ),
      );

      expect(firstCall.ensureOnce).not.toHaveBeenCalled();
    });
  });
});
