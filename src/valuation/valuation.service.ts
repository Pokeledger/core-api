import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  toValuation,
  type CollectionValuation,
  type PossessionRow,
} from './valuation-view';

@Injectable()
export class ValuationService {
  constructor(private readonly prisma: PrismaService) {}

  // Estimation de toute la collection de l'utilisateur, sans pagination (le contrat du
  // frontend exige un instantane complet et coherent). L'utilisateur vient de la session.
  // Core lit les prix deja stockes par catalog-sync : il n'appelle jamais Cardex.
  async estimate(
    userId: string,
    now: Date = new Date(),
  ): Promise<CollectionValuation> {
    const rows: PossessionRow[] = await this.prisma.item.findMany({
      where: { userId, quantity: { gt: 0 } },
      select: {
        id: true,
        cardId: true,
        finish: true,
        quantity: true,
        card: {
          select: {
            name: true,
            collectionNumber: true,
            set: { select: { name: true } },
            prices: {
              select: {
                finish: true,
                amount: true,
                currency: true,
                source: true,
                referencedAt: true,
                referencedAtIsReadDate: true,
              },
            },
          },
        },
      },
      orderBy: [
        { card: { name: 'asc' } },
        { cardId: 'asc' },
        { finish: 'asc' },
      ],
    });
    return toValuation(rows, now);
  }
}
