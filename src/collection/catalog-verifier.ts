import { Injectable } from '@nestjs/common';

// Verdict de catalog-sync pour une carte absente de la base locale (RM-CAT-14).
export type VerificationResult =
  { status: 'found' } | { status: 'absent' } | { status: 'unavailable' };

// Criteres de recherche d'une carte qui n'a pas d'identifiant fournisseur.
// Le numero de collection reste une chaine (« 136 », « TG05 »).
export interface CardCriteria {
  setId: string;
  name: string;
  number: string;
}

// PORT : Core ne parle jamais a Cardex. Il demande a catalog-sync (job `verify`
// via Redis). Le format des messages Redis n'est pas encore approuve.
export abstract class CatalogVerifier {
  // `found` ne doit etre rendu qu'apres que la carte est enregistree en base.
  abstract verifyCard(cardId: string): Promise<VerificationResult>;
  // Carte locale (RM-CAT-12) : on ne la cree que si catalog-sync confirme `absent`.
  abstract verifyCardByCriteria(
    criteria: CardCriteria,
  ): Promise<VerificationResult>;
}

// Doublure de développement quand REDIS_URL n'est pas défini : conclut toujours `absent`, donc 404.
// Refusée en production (voir createCatalogVerifier) ; sinon c'est le client BullMQ qui est utilisé.
@Injectable()
export class StubCatalogVerifier extends CatalogVerifier {
  verifyCard(): Promise<VerificationResult> {
    return Promise.resolve({ status: 'absent' });
  }

  verifyCardByCriteria(): Promise<VerificationResult> {
    return Promise.resolve({ status: 'absent' });
  }
}
