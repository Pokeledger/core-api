import { ConflictException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';

// 5 demandes identiques en meme temps doivent toutes aboutir : chaque tour de
// course laisse au moins une gagnante, donc il faut jusqu'a 5 essais.
const MAX_ATTEMPTS = 5;
const BACKOFF_BASE_MS = 10;
const BACKOFF_JITTER_MS = 20;
const SERIALIZATION_FAILURE = 'P2034';
const UNIQUE_VIOLATION = 'P2002';

// Avec le pilote PostgreSQL de Prisma, un conflit d'ecriture (SQLSTATE 40001/40P01)
// n'arrive pas en PrismaClientKnownRequestError P2034 mais en DriverAdapterError.
function isDriverWriteConflict(error: unknown): boolean {
  if (!(error instanceof Error) || error.name !== 'DriverAdapterError') {
    return false;
  }
  const cause = (error as { cause?: { kind?: unknown } }).cause;
  return cause?.kind === 'TransactionWriteConflict';
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

// Rejoue une operation qui a perdu une course contre une ecriture concurrente
// (conflit de serialisation, ou doublon cree entre-temps si demande).
export async function withSerializableRetry<T>(
  operation: () => Promise<T>,
  options: { retryUniqueConflict?: boolean } = {},
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      const code =
        error instanceof Prisma.PrismaClientKnownRequestError
          ? error.code
          : undefined;
      const retryable =
        code === SERIALIZATION_FAILURE ||
        isDriverWriteConflict(error) ||
        (options.retryUniqueConflict === true && code === UNIQUE_VIOLATION);
      if (!retryable) throw error;
      if (attempt < MAX_ATTEMPTS) {
        // Petite pause aleatoire : les perdantes ne repartent pas toutes au meme instant.
        await sleep(
          BACKOFF_BASE_MS * attempt + Math.random() * BACKOFF_JITTER_MS,
        );
        continue;
      }
      // Doublon persistant (P2002) : l'erreur d'origine dit la verite ; le
      // message « mises a jour concurrentes » ne vaut que pour P2034.
      if (code === UNIQUE_VIOLATION) throw error;
      throw new ConflictException(
        'Could not complete the request due to concurrent updates; retry the request',
      );
    }
  }
}
