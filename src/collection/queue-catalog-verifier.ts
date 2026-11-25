import type { OnModuleDestroy } from '@nestjs/common';
import { CatalogVerifier } from './catalog-verifier';
import type { CardCriteria, VerificationResult } from './catalog-verifier';
import type { WindowHit } from './catalog-verify-rate-limiter';

// RM-CAT-14 : on attend le verdict de catalog-sync trois secondes au plus.
export const VERIFY_TIMEOUT_MS = 3000;
// Limites du worker : un id plus long, vide ou « . » / « .. » ne peut pas
// etre un identifiant fournisseur.
const MAX_PROVIDER_ID_LENGTH = 200;

// PORT du transport : envoie un job `verify` et rend sa reponse brute.
export interface VerifyJobClient {
  run(data: unknown, timeoutMs: number): Promise<unknown>;
  // Compteur dans le meme Redis (limite de verifications, P2A26E1-210).
  countInWindow?(key: string, windowSeconds: number): Promise<WindowHit>;
  close?(): Promise<void>;
}

const STATUSES = ['found', 'absent', 'unavailable'] as const;

function toVerdict(result: unknown): VerificationResult {
  const status =
    result && typeof result === 'object'
      ? (result as { status?: unknown }).status
      : undefined;
  return (STATUSES as readonly unknown[]).includes(status)
    ? ({ status } as VerificationResult)
    : { status: 'unavailable' };
}

function isPossibleProviderId(cardId: string): boolean {
  return (
    cardId.length > 0 &&
    cardId.length <= MAX_PROVIDER_ID_LENGTH &&
    cardId !== '.' &&
    cardId !== '..'
  );
}

// Demande a catalog-sync (job `verify` via Redis) de verifier une carte chez
// Cardex. Core ne parle jamais a Cardex. Une panne, un timeout ou une reponse
// illisible donnent `unavailable` : une panne n'est jamais une absence.
export class QueueCatalogVerifier
  extends CatalogVerifier
  implements OnModuleDestroy
{
  // Present seulement si le transport sait compter : la limite passe alors par Redis.
  readonly countInWindow?: (
    key: string,
    windowSeconds: number,
  ) => Promise<WindowHit>;

  constructor(private readonly client: VerifyJobClient) {
    super();
    const count = client.countInWindow?.bind(client);
    if (count) this.countInWindow = count;
  }

  async verifyCard(cardId: string): Promise<VerificationResult> {
    if (!isPossibleProviderId(cardId)) return { status: 'absent' };
    try {
      const result = await this.client.run(
        { type: 'card', id: cardId },
        VERIFY_TIMEOUT_MS,
      );
      return toVerdict(result);
    } catch {
      return { status: 'unavailable' };
    }
  }

  async verifyCardByCriteria(
    criteria: CardCriteria,
  ): Promise<VerificationResult> {
    try {
      const result = await this.client.run(
        { type: 'card', criteria },
        VERIFY_TIMEOUT_MS,
      );
      return toVerdict(result);
    } catch {
      return { status: 'unavailable' };
    }
  }

  // Nest ne ferme que le fournisseur lui-meme : on ferme ici le transport.
  async onModuleDestroy(): Promise<void> {
    await this.client.close?.();
  }
}
