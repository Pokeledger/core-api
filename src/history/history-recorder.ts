import type { FinishName } from '../collection/finish';
import type { Prisma } from '../generated/prisma/client';

// RM-HIS-01 / RM-HIS-03 : un evenement par acquisition, retrait ou correction valide,
// ecrit avec le client de la TRANSACTION de la mutation : s'il echoue, la mutation aussi.
// L'import (RM-HIS-02) a son propre evenement, avec un bilan : il n'est pas ecrit ici.

export interface MovementEvent {
  userId: string;
  type: 'acquisition' | 'removal' | 'correction';
  cardId: string;
  finish: FinishName;
  previousFinish?: FinishName;
  // Signee : positive pour une acquisition, negative pour un retrait. Une correction de
  // finition porte la quantite deplacee, positive (docs/api/history.md).
  quantityDelta: number;
}

export function recordMovement(
  tx: Pick<Prisma.TransactionClient, 'movementEvent'>,
  event: MovementEvent,
) {
  return tx.movementEvent.create({ data: event });
}
