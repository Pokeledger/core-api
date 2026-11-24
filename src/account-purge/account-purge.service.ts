import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

// Nombre de comptes purgés au plus par passage : un passage reste court, le suivant reprend.
const BATCH = 50;

export interface PurgeReport {
  purged: number;
  failed: number;
}

/**
 * Purge des données d'un compte supprimé (RM-ACC-11, P2A26E1-199).
 *
 * Auth supprime le compte et ses sessions puis inscrit l'id dans auth.account_deletions, que Core lit
 * en SELECT seulement (jamais d'écriture dans auth). Core supprime ici tout ce qu'il possède pour cet
 * id, puis note la purge dans collection.account_purges, dans la MÊME transaction : une purge est
 * faite en entier ou pas du tout, et un passage suivant reprend ce qui reste. Rejouer ne trouve plus
 * rien. Un compte en échec n'empêche pas les autres.
 *
 * Entre la suppression et la purge, aucune donnée n'est lisible : toutes les routes exigent une
 * session, et Auth a supprimé les siennes.
 */
@Injectable()
export class AccountPurgeService {
  private readonly logger = new Logger(AccountPurgeService.name);

  constructor(private readonly prisma: PrismaService) {}

  async purgePending(): Promise<PurgeReport> {
    const pending = await this.prisma.$queryRaw<{ user_id: string }[]>(
      Prisma.sql`SELECT d.user_id::text AS user_id
        FROM auth.account_deletions AS d
        WHERE NOT EXISTS (
          SELECT 1 FROM collection.account_purges AS p WHERE p.user_id = d.user_id
        )
        ORDER BY d.requested_at, d.user_id
        LIMIT ${BATCH}`,
    );
    const report: PurgeReport = { purged: 0, failed: 0 };
    for (const { user_id: userId } of pending) {
      try {
        await this.purgeUser(userId);
        report.purged++;
      } catch (error) {
        report.failed++;
        // Jamais l'id dans le journal : il désigne une personne. Le passage suivant réessaie.
        // Le code et les métadonnées Prisma (contrainte, modèle) ne contiennent pas l'id et suffisent à diagnostiquer.
        this.logger.error(
          'Account purge failed; it will be retried',
          error instanceof Prisma.PrismaClientKnownRequestError
            ? `${error.code} ${JSON.stringify(error.meta ?? {})}`
            : error instanceof Error
              ? error.name
              : undefined,
        );
      }
    }
    return report;
  }

  /** Supprime toutes les données de Core d'un compte, puis note la purge. Idempotent. */
  purgeUser(userId: string): Promise<void> {
    return this.prisma.$transaction(
      async (tx) => {
        // Social : propositions où le compte participe (même acceptées, chez l'autre participant
        // aussi ; point signalé à la PO), offres, demandes et amitiés, puis le profil.
        await tx.tradeProposal.deleteMany({
          where: { OR: [{ requesterId: userId }, { ownerId: userId }] },
        });
        await tx.tradeOffer.deleteMany({ where: { ownerId: userId } });
        await tx.friendRequest.deleteMany({
          where: { OR: [{ senderId: userId }, { recipientId: userId }] },
        });
        await tx.friendship.deleteMany({
          where: { OR: [{ userLowId: userId }, { userHighId: userId }] },
        });
        await tx.profile.deleteMany({ where: { id: userId } });
        await tx.accountPreference.deleteMany({ where: { userId } });

        // Historique (les événements d'import avant leur lot : clé RESTRICT).
        await tx.movementEvent.deleteMany({ where: { userId } });
        await tx.importEvent.deleteMany({ where: { userId } });
        await tx.inventoryImport.deleteMany({ where: { userId } });

        // Objectifs et wishlist (leurs cartes partent en cascade).
        await tx.objective.deleteMany({ where: { userId } });

        // Classeurs, puis possessions et leurs photos (liens de classeur et offres en cascade).
        await tx.binder.deleteMany({ where: { userId } });
        await tx.item.deleteMany({ where: { userId } });

        // Cartes locales créées par le compte (RM-CAT-12), en dernier : plus rien ne les référence.
        await tx.card.deleteMany({ where: { ownerId: userId } });

        await tx.accountPurge.upsert({
          where: { userId },
          create: { userId },
          update: {},
        });
      },
      { timeout: 60_000 },
    );
  }
}
