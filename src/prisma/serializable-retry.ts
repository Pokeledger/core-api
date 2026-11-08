import { ConflictException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';

const MAX_ATTEMPTS = 3;
const SERIALIZATION_FAILURE = 'P2034';
const UNIQUE_VIOLATION = 'P2002';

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
        (options.retryUniqueConflict === true && code === UNIQUE_VIOLATION);
      if (!retryable) throw error;
      if (attempt >= MAX_ATTEMPTS) {
        throw new ConflictException(
          'Could not complete the request due to concurrent updates; retry the request',
        );
      }
    }
  }
}
