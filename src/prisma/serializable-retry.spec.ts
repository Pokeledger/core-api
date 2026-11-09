import { ConflictException } from '@nestjs/common';
import { withSerializableRetry } from './serializable-retry';

// Forme de l'erreur que le pilote PostgreSQL de Prisma remonte pour SQLSTATE 40001/40P01.
function writeConflict(): Error {
  return Object.assign(new Error('write conflict'), {
    name: 'DriverAdapterError',
    cause: { kind: 'TransactionWriteConflict' },
  });
}

describe('withSerializableRetry', () => {
  it('retries when the driver reports a transaction write conflict', async () => {
    const operation = jest
      .fn<Promise<string>, []>()
      .mockRejectedValueOnce(writeConflict())
      .mockResolvedValue('ok');

    await expect(withSerializableRetry(operation)).resolves.toBe('ok');
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it('answers 409 after five write conflicts in a row', async () => {
    const operation = jest.fn().mockRejectedValue(writeConflict());

    await expect(withSerializableRetry(operation)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(operation).toHaveBeenCalledTimes(5);
  });

  it('does not retry other errors', async () => {
    const failure = new Error('boom');
    const operation = jest.fn().mockRejectedValue(failure);

    await expect(withSerializableRetry(operation)).rejects.toBe(failure);
    expect(operation).toHaveBeenCalledTimes(1);
  });
});
