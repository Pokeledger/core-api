import { ServiceUnavailableException } from '@nestjs/common';
import { AuthUserEmailService } from './auth-user-email.service';

describe('AuthUserEmailService', () => {
  const originalUrl = process.env.AUTH_INTERNAL_API_URL;
  const originalKey = process.env.AUTH_INTERNAL_API_KEY;
  const originalFetch = global.fetch;
  let service: AuthUserEmailService;

  beforeEach(() => {
    process.env.AUTH_INTERNAL_API_URL = 'http://auth.internal';
    process.env.AUTH_INTERNAL_API_KEY = 'test-secret';
    global.fetch = jest.fn() as jest.Mock;
    service = new AuthUserEmailService();
  });
  afterEach(() => {
    if (originalUrl === undefined) delete process.env.AUTH_INTERNAL_API_URL;
    else process.env.AUTH_INTERNAL_API_URL = originalUrl;
    if (originalKey === undefined) delete process.env.AUTH_INTERNAL_API_KEY;
    else process.env.AUTH_INTERNAL_API_KEY = originalKey;
    global.fetch = originalFetch;
  });

  it('returns only the email field and authenticates the internal request', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ email: 'a@example.test', name: 'ignored' }) });
    await expect(service.getUserEmail('user-1')).resolves.toBe('a@example.test');
    expect(global.fetch).toHaveBeenCalledWith(
      'http://auth.internal/internal/users/user-1/email',
      { headers: { authorization: 'Bearer test-secret', accept: 'application/json' } },
    );
  });

  it('fails closed when Auth is not configured', async () => {
    delete process.env.AUTH_INTERNAL_API_URL;
    await expect(service.getUserEmail('user-1')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('does not return data when Auth fails', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({ ok: false });
    await expect(service.getUserEmail('user-1')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
