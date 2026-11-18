import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUserEmailService } from '../auth-user-email/auth-user-email.service';

@Injectable()
export class ExchangesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly userEmail: AuthUserEmailService,
  ) {}

  async getProposalContacts(proposalId: string, requesterId: string) {
    const proposal = await this.prisma.exchangeProposal.findUnique({
      where: { id: proposalId },
      select: { id: true, proposerId: true, recipientId: true, status: true },
    });
    if (!proposal) throw new NotFoundException('Exchange proposal not found.');

    if (requesterId !== proposal.proposerId && requesterId !== proposal.recipientId) {
      throw new ForbiddenException('You are not a participant in this exchange.');
    }
    if (proposal.status !== 'accepted') {
      throw new ForbiddenException('Contacts are available only for accepted exchanges.');
    }

    const [proposerEmail, recipientEmail] = await Promise.all([
      this.userEmail.getUserEmail(proposal.proposerId),
      this.userEmail.getUserEmail(proposal.recipientId),
    ]);

    return {
      proposalId: proposal.id,
      status: proposal.status,
      participants: [
        { userId: proposal.proposerId, email: proposerEmail },
        { userId: proposal.recipientId, email: recipientEmail },
      ],
    };
  }
}
