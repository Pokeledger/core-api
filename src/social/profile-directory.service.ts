import { Injectable } from '@nestjs/common';
import type { AuthenticatedSession } from '../auth-guard';
import { PrismaService } from '../prisma/prisma.service';

// Les comptes sont connus de Core par leur profil. Un compte qui agit (offre, demande d'ami,
// proposition) doit donc en avoir un : on le cree au premier passage, avec le pseudo de la
// session Auth (la seule source du pseudo), et on garde ce pseudo aligne. Le nom affiche et la
// revision ne bougent pas. Source unique : ProfilesService l'utilise aussi.
@Injectable()
export class ProfileDirectory {
  constructor(private readonly prisma: PrismaService) {}

  async ensure({ userId, username }: AuthenticatedSession): Promise<void> {
    await this.prisma.profile.createMany({
      data: { id: userId, username, displayName: username },
      skipDuplicates: true,
    });
    await this.prisma.profile.updateMany({
      where: { id: userId, NOT: { username } },
      data: { username },
    });
    // La migration ne peut remplir owner_id que si le profil existe deja (cle vers
    // profiles). Les offres posees avant, par le service 163 qui n'ecrit pas cette
    // colonne, restent nulles : on les rattache ici, sans ecraser une valeur deja pose.
    await this.prisma.$executeRaw`
      UPDATE collection.trade_offers AS offer
      SET owner_id = ${userId}::uuid
      FROM collection.items AS item
      WHERE item.id = offer.item_id
        AND item."userId" = ${userId}::uuid
        AND offer.owner_id IS NULL
    `;
  }
}
