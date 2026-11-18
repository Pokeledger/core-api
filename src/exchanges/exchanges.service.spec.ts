import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ExchangesService } from './exchanges.service';

const proposal = {
  id: 'proposal-1',
  proposerId: 'user-a',
  recipientId: 'user-b',
  status: 'accepted',
};

describe('ExchangesService.getProposalContacts', () => {
  const findUnique = jest.fn();
  const getUserEmail = jest.fn();
  let service: ExchangesService;

  beforeEach(() => {
    jest.clearAllMocks();
    findUnique.mockResolvedValue(proposal);
    getUserEmail.mockImplementation(async (id: string) => `${id}@example.test`);
    service = new ExchangesService(
      { exchangeProposal: { findUnique } } as never,
      { getUserEmail } as never,
    );
  });

  it.each(['user-a', 'user-b'])(
    'allows participant %s to retrieve both contact emails after acceptance',
    async (requesterId) => {
      await expect(service.getProposalContacts('proposal-1', requesterId)).resolves.toEqual({
        proposalId: 'proposal-1',
        status: 'accepted',
        participants: [
          { userId: 'user-a', email: 'user-a@example.test' },
          { userId: 'user-b', email: 'user-b@example.test' },
        ],
      });
      expect(getUserEmail).toHaveBeenNthCalledWith(1, 'user-a');
      expect(getUserEmail).toHaveBeenNthCalledWith(2, 'user-b');
    },
  );

  it('denies an outsider and does not look up either email', async () => {
    await expect(service.getProposalContacts('proposal-1', 'outsider')).rejects.toBeInstanceOf(ForbiddenException);
    expect(getUserEmail).not.toHaveBeenCalled();
  });

  it.each(['pending', 'rejected'])(
    'denies contact access when proposal status is %s',
    async (status) => {
      findUnique.mockResolvedValue({ ...proposal, status });
      await expect(service.getProposalContacts('proposal-1', 'user-a')).rejects.toBeInstanceOf(ForbiddenException);
      expect(getUserEmail).not.toHaveBeenCalled();
    },
  );

  it('returns not found for an unknown proposal', async () => {
    findUnique.mockResolvedValue(null);
    await expect(service.getProposalContacts('missing', 'user-a')).rejects.toBeInstanceOf(NotFoundException);
    expect(getUserEmail).not.toHaveBeenCalled();
  });
});
