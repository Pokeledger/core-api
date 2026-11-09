import { Queue, QueueEvents } from 'bullmq';
import type { VerifyJobClient } from './queue-catalog-verifier';

// Memes noms que le worker de catalog-sync (voir son README, section transport).
export const CATALOG_QUEUE = 'catalog-sync';
export const VERIFY_JOB = 'verify';
const RETENTION_SECONDS = 3600;

// Une connexion prete a envoyer un job `verify` et a attendre sa reponse.
export interface VerifyConnection {
  submitAndWait(data: unknown, timeoutMs: number): Promise<unknown>;
  close(): Promise<void>;
}

export type ConnectVerify = (redisUrl: string) => Promise<VerifyConnection>;

// Ouvre les vraies connexions BullMQ. Ne rend la main que lorsque Redis repond ;
// si l'ouverture echoue, tout ce qui a ete ouvert est ferme (rien de casse n'est garde).
export const connectBullmq: ConnectVerify = async (redisUrl) => {
  const connection = { url: redisUrl };
  const events = new QueueEvents(CATALOG_QUEUE, { connection });
  const queue = new Queue(CATALOG_QUEUE, { connection });
  try {
    await Promise.all([events.waitUntilReady(), queue.waitUntilReady()]);
  } catch (error) {
    await Promise.allSettled([queue.close(), events.close()]);
    throw error;
  }
  return {
    async submitAndWait(data, timeoutMs) {
      const job = await queue.add(VERIFY_JOB, data, {
        // Garder le job un moment : le supprimer a la fin pourrait le faire
        // disparaitre avant que Core ait lu son resultat.
        removeOnComplete: { age: RETENTION_SECONDS },
        removeOnFail: { age: RETENTION_SECONDS },
      });
      return job.waitUntilFinished(events, timeoutMs);
    },
    async close() {
      await Promise.all([queue.close(), events.close()]);
    },
  };
};

// Une seule echeance pour TOUTE l'operation (ouverture, envoi, attente). Sans elle, un Redis
// injoignable ferait attendre la requete indefiniment (ioredis retente la connexion sans fin).
function withDeadline<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('verify_timeout')), timeoutMs);
  });
  // Si l'echeance gagne, l'echec tardif du travail ne doit pas devenir une erreur non geree.
  work.catch(() => undefined);
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

// Client BullMQ reel. Les connexions ne s'ouvrent qu'au premier verify et se
// ferment a l'arret de Core.
export class BullmqVerifyClient implements VerifyJobClient {
  private connection: VerifyConnection | undefined;
  private opening: Promise<VerifyConnection> | undefined;
  private closed = false;

  constructor(
    private readonly redisUrl: string,
    private readonly connect: ConnectVerify = connectBullmq,
  ) {}

  run(data: unknown, timeoutMs: number): Promise<unknown> {
    return withDeadline(this.runOnce(data, timeoutMs), timeoutMs);
  }

  async close(): Promise<void> {
    this.closed = true;
    const connection = this.connection;
    this.connection = undefined;
    // Une ouverture encore en cours n'est pas attendue : Redis peut etre injoignable.
    await connection?.close();
  }

  private async runOnce(data: unknown, timeoutMs: number): Promise<unknown> {
    const connection = await this.open();
    return connection.submitAndWait(data, timeoutMs);
  }

  // Les appels simultanes partagent une seule tentative d'ouverture. Une tentative qui echoue
  // n'est pas conservee : l'appel suivant en refait une neuve.
  private open(): Promise<VerifyConnection> {
    if (this.connection) return Promise.resolve(this.connection);
    this.opening ??= this.connect(this.redisUrl)
      .then(async (connection) => {
        if (this.closed) {
          await connection.close();
          throw new Error('verify_client_closed');
        }
        this.connection = connection;
        return connection;
      })
      .finally(() => {
        this.opening = undefined;
      });
    return this.opening;
  }
}
