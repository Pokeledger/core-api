import { Injectable, ServiceUnavailableException } from '@nestjs/common';

/** Contrat avec Auth : GET /internal/users/:userId/email -> { email: string }. */
@Injectable()
export class AuthUserEmailService {
  /** Retourne exclusivement le courriel du compte; aucun autre champ utilisateur n'est lu. */
  async getUserEmail(userId: string): Promise<string> {
    const baseUrl = process.env.AUTH_INTERNAL_API_URL;
    const apiKey = process.env.AUTH_INTERNAL_API_KEY;
    if (!baseUrl || !apiKey) {
      throw new ServiceUnavailableException('User contact lookup is not configured.');
    }

    let response: Response;
    try {
      response = await fetch(
        `${baseUrl.replace(/\/$/, '')}/internal/users/${encodeURIComponent(userId)}/email`,
        { headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json' } },
      );
    } catch {
      throw new ServiceUnavailableException('Unable to retrieve user contact.');
    }
    if (!response.ok) {
      throw new ServiceUnavailableException('Unable to retrieve user contact.');
    }
    const body: unknown = await response.json();
    if (
      !body || typeof body !== 'object' || !('email' in body) ||
      typeof body.email !== 'string' || !body.email
    ) {
      throw new ServiceUnavailableException('Auth returned an invalid email response.');
    }
    return body.email;
  }
}
