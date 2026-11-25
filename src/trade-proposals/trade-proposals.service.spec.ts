import { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import type { ProfileDirectory } from '../social/profile-directory.service';
import type { SocialGraphService } from '../social/social-graph.service';
import { TradeProposalsService } from './trade-proposals.service';

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const STRANGER = '33333333-3333-4333-8333-333333333333';
const OFFER = '0f1e2d3c-4b5a-4697-8a9b-0c1d2e3f4a5b';
const PROPOSAL = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const SESSION = { userId: ME, username: 'TrainerA', role: 'user' as const };

const profile = (id: string) => ({
  id,
  username: id.slice(0, 4),
  displayName: id.slice(0, 4),
  visibility: 'public' as const,
  avatarId: null,
});
const CARD = {
  id: 'swsh3-136',
  providerId: 'swsh3-136',
  ownerId: null,
  setId: 'swsh3',
  set: { name: 'Darkness Ablaze', total: 201 },
  name: 'Eevee',
  collectionNumber: '136',
  pokedexNumbers: [133],
  rarity: 'Rare',
  supertype: 'Pokémon',
  types: [],
  subtypes: [],
  evolvesFrom: null,
  imageSmall: null,
  imageLarge: null,
  isSecret: false,
  hasNormal: null,
  hasHolo: null,
  hasReverse: null,
  status: 'active',
  updatedAt: new Date('2026-11-01T00:00:00.000Z'),
};
const offerRow = (overrides: Record<string, unknown> = {}) => ({
  id: OFFER,
  ownerId: OTHER,
  status: 'active',
  quantity: 3,
  item: { userId: OTHER, quantity: 5, card: { ownerId: null } },
  ...overrides,
});
const proposalRow = (overrides: Record<string, unknown> = {}) => ({
  id: PROPOSAL,
  offerId: OFFER,
  requesterId: ME,
  ownerId: OTHER,
  quantity: 2,
  status: 'pending',
  revision: 1,
  requester: profile(ME),
  owner: profile(OTHER),
  cards: [],
  offer: {
    status: 'active',
    quantity: 3,
    item: { userId: OTHER, quantity: 5, card: { ownerId: null } },
  },
  ...overrides,
});
const lineRow = (overrides: Record<string, unknown> = {}) => ({
  itemId: 7,
  cardId: 'swsh3-136',
  finish: 'holo',
  quantity: 1,
  card: CARD,
  ...overrides,
});
const ownedRow = (overrides: Record<string, unknown> = {}) => ({
  id: 7,
  cardId: 'swsh3-136',
  finish: 'holo',
  quantity: 2,
  card: { ownerId: null },
  ...overrides,
});

function setup() {
  const prisma = {
    item: { findMany: jest.fn().mockResolvedValue([]) },
    tradeOffer: { findFirst: jest.fn() },
    tradeProposal: {
      create: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      update: jest.fn(),
    },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((work: (tx: unknown) => unknown) =>
    work(prisma),
  );
  const profiles = { ensure: jest.fn().mockResolvedValue(undefined) };
  const visible = { OR: [{ owner: { visibility: 'public' } }] };
  const graph = { visibleOffersWhere: jest.fn().mockResolvedValue(visible) };
  const service = new TradeProposalsService(
    prisma as unknown as PrismaService,
    profiles as unknown as ProfileDirectory,
    graph as unknown as SocialGraphService,
  );
  return { prisma, profiles, graph, visible, service };
}

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return 'no error';
  } catch (error) {
    const body = (
      error as { getResponse?: () => { code?: string } }
    ).getResponse?.();
    return body?.code ?? String(error);
  }
};
const input = (overrides: Record<string, unknown> = {}) => ({
  offerId: OFFER,
  quantity: 2,
  offeredItems: [] as { itemId: number | null; quantity: number }[],
  ...overrides,
});

describe('TradeProposalsService.create', () => {
  it('ensures the requester profile, filters the offer by visibility and creates the proposal', async () => {
    const { prisma, profiles, graph, visible, service } = setup();
    prisma.tradeOffer.findFirst.mockResolvedValue(offerRow());
    prisma.tradeProposal.create.mockResolvedValue(proposalRow());

    const view = await service.create(SESSION, input());

    expect(profiles.ensure).toHaveBeenCalledWith(SESSION);
    expect(graph.visibleOffersWhere).toHaveBeenCalledWith(ME);
    expect(prisma.tradeOffer.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { AND: [{ id: OFFER }, visible] } }),
    );
    expect(prisma.tradeProposal.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          offerId: OFFER,
          requesterId: ME,
          ownerId: OTHER,
          quantity: 2,
          cards: { create: [] },
        },
      }),
    );
    expect(view).toMatchObject({
      status: 'pending',
      revision: 1,
      offeredCards: [],
    });
  });

  it('stores the private itemId and a snapshot of every offered card', async () => {
    const { prisma, service } = setup();
    prisma.item.findMany.mockResolvedValue([ownedRow()]);
    prisma.tradeOffer.findFirst.mockResolvedValue(offerRow());
    prisma.tradeProposal.create.mockResolvedValue(
      proposalRow({ cards: [lineRow()] }),
    );

    const view = await service.create(
      SESSION,
      input({ offeredItems: [{ itemId: 7, quantity: 1 }] }),
    );

    expect(prisma.item.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: [7] }, userId: ME } }),
    );
    expect(prisma.tradeProposal.create.mock.calls[0][0].data.cards).toEqual({
      create: [{ itemId: 7, cardId: 'swsh3-136', finish: 'holo', quantity: 1 }],
    });
    expect(view.offeredCards).toEqual([
      expect.objectContaining({ finish: 'holo', quantity: 1 }),
    ]);
    expect(JSON.stringify(view)).not.toContain('itemId');
  });

  it('answers 404 OFFER_NOT_FOUND to an invisible, unknown or malformed offer', async () => {
    const { prisma, service } = setup();
    prisma.tradeOffer.findFirst.mockResolvedValue(null);
    expect(await codeOf(service.create(SESSION, input()))).toBe(
      'OFFER_NOT_FOUND',
    );
    expect(
      await codeOf(service.create(SESSION, input({ offerId: 'nope' }))),
    ).toBe('OFFER_NOT_FOUND');
    expect(prisma.tradeProposal.create).not.toHaveBeenCalled();
  });

  it('refuses the own offer with VALIDATION_FAILED on offerId', async () => {
    const { prisma, service } = setup();
    prisma.tradeOffer.findFirst.mockResolvedValue(
      offerRow({
        ownerId: ME,
        item: { userId: ME, quantity: 5, card: { ownerId: null } },
      }),
    );
    await expect(service.create(SESSION, input())).rejects.toMatchObject({
      response: {
        code: 'VALIDATION_FAILED',
        errors: [{ field: 'offerId', code: 'OWN_OFFER' }],
      },
    });
  });

  it.each([
    ['a withdrawn offer', offerRow({ status: 'withdrawn' })],
    ['a quantity above the offered one', offerRow({ quantity: 1 })],
    [
      'a quantity above the owner stock',
      offerRow({
        item: { userId: OTHER, quantity: 1, card: { ownerId: null } },
      }),
    ],
    [
      'a personal card',
      offerRow({
        item: { userId: OTHER, quantity: 5, card: { ownerId: 'x' } },
      }),
    ],
  ])('answers 409 OFFER_UNAVAILABLE to %s', async (_label, row) => {
    const { prisma, service } = setup();
    prisma.tradeOffer.findFirst.mockResolvedValue(row);
    expect(await codeOf(service.create(SESSION, input()))).toBe(
      'OFFER_UNAVAILABLE',
    );
  });

  it.each([
    ['an unknown possession', [], { itemId: 7, quantity: 1 }],
    ['an unreadable itemId', [], { itemId: null, quantity: 1 }],
    [
      'a quantity above the stock',
      [ownedRow({ quantity: 1 })],
      { itemId: 7, quantity: 2 },
    ],
    [
      'a personal card',
      [ownedRow({ card: { ownerId: 'x' } })],
      { itemId: 7, quantity: 1 },
    ],
  ])(
    'answers 409 OFFER_UNAVAILABLE to %s in return',
    async (_l, owned, wanted) => {
      const { prisma, service } = setup();
      prisma.item.findMany.mockResolvedValue(owned);
      prisma.tradeOffer.findFirst.mockResolvedValue(offerRow());
      expect(
        await codeOf(
          service.create(SESSION, input({ offeredItems: [wanted] })),
        ),
      ).toBe('OFFER_UNAVAILABLE');
      expect(prisma.tradeProposal.create).not.toHaveBeenCalled();
    },
  );

  it('turns a foreign-key failure (offer deleted meanwhile) into 404, never a 500', async () => {
    const { prisma, service } = setup();
    prisma.tradeOffer.findFirst.mockResolvedValue(offerRow());
    prisma.tradeProposal.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('fk', {
        code: 'P2003',
        clientVersion: 'test',
      }),
    );
    expect(await codeOf(service.create(SESSION, input()))).toBe(
      'OFFER_NOT_FOUND',
    );
  });
});

describe('TradeProposalsService.list and findById', () => {
  it('lists the received proposals of the owner, newest first', async () => {
    const { prisma, service } = setup();
    prisma.tradeProposal.findMany.mockResolvedValue([proposalRow()]);
    prisma.tradeProposal.count.mockResolvedValue(1);

    const page = await service.list(OTHER, {
      direction: 'incoming',
      status: 'pending',
      page: 2,
      pageSize: 5,
    });

    expect(prisma.tradeProposal.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { ownerId: OTHER, status: 'pending' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 5,
        take: 5,
      }),
    );
    expect(page).toMatchObject({ page: 2, pageSize: 5, total: 1 });
    expect(page.items).toHaveLength(1);
  });

  it('lists the sent proposals of the requester without a status filter', async () => {
    const { prisma, service } = setup();
    await service.list(ME, { direction: 'outgoing', page: 1, pageSize: 20 });
    expect(prisma.tradeProposal.findMany.mock.calls[0][0].where).toEqual({
      requesterId: ME,
    });
  });

  it('filters on the status `completed` like on any other', async () => {
    const { prisma, service } = setup();
    await service.list(ME, {
      direction: 'outgoing',
      status: 'completed',
      page: 1,
      pageSize: 20,
    });
    expect(prisma.tradeProposal.findMany.mock.calls[0][0].where).toEqual({
      requesterId: ME,
      status: 'completed',
    });
  });

  it('reads a proposal for a participant only (404 PROPOSAL_NOT_FOUND otherwise)', async () => {
    const { prisma, service } = setup();
    prisma.tradeProposal.findFirst.mockResolvedValueOnce(proposalRow());
    await expect(service.findById(ME, PROPOSAL)).resolves.toMatchObject({
      id: PROPOSAL,
    });
    expect(prisma.tradeProposal.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: PROPOSAL, OR: [{ requesterId: ME }, { ownerId: ME }] },
      }),
    );
    prisma.tradeProposal.findFirst.mockResolvedValueOnce(null);
    expect(await codeOf(service.findById(STRANGER, PROPOSAL))).toBe(
      'PROPOSAL_NOT_FOUND',
    );
  });
});

describe('TradeProposalsService.transition', () => {
  const run = (
    ctx: ReturnType<typeof setup>,
    user: string,
    action: 'accept' | 'reject' | 'cancel' | 'complete',
    revision = 1,
  ) => ctx.service.transition(user, PROPOSAL, action, revision);

  it.each([
    [OTHER, 'accept', 'pending', 'accepted'],
    [OTHER, 'reject', 'pending', 'rejected'],
    [ME, 'cancel', 'pending', 'cancelled'],
    [ME, 'cancel', 'accepted', 'cancelled'],
    [OTHER, 'cancel', 'accepted', 'cancelled'],
    [ME, 'complete', 'accepted', 'completed'],
    [OTHER, 'complete', 'accepted', 'completed'],
  ] as const)(
    '%s %s on a %s proposal gives %s and bumps the revision',
    async (user, action, from, to) => {
      const ctx = setup();
      ctx.prisma.tradeProposal.findFirst.mockResolvedValue(
        proposalRow({ status: from }),
      );
      ctx.prisma.tradeProposal.update.mockResolvedValue(
        proposalRow({ status: to, revision: 2 }),
      );

      const view = await run(ctx, user, action);

      expect(ctx.prisma.tradeProposal.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { status: to, revision: { increment: 1 } },
        }),
      );
      expect(view).toMatchObject({ status: to, revision: 2 });
    },
  );

  it.each([
    [ME, 'accept', 'pending'],
    [ME, 'reject', 'pending'],
    [OTHER, 'cancel', 'pending'],
    [OTHER, 'accept', 'accepted'],
    [OTHER, 'reject', 'accepted'],
    [OTHER, 'accept', 'rejected'],
    [ME, 'cancel', 'rejected'],
    [ME, 'cancel', 'cancelled'],
    [ME, 'complete', 'pending'],
    [OTHER, 'complete', 'pending'],
    [ME, 'complete', 'rejected'],
    [OTHER, 'complete', 'cancelled'],
    [ME, 'complete', 'completed'],
    [OTHER, 'complete', 'completed'],
    [ME, 'cancel', 'completed'],
    [OTHER, 'cancel', 'completed'],
    [OTHER, 'accept', 'completed'],
    [OTHER, 'reject', 'completed'],
  ] as const)(
    '%s %s on a %s proposal is 409 INVALID_TRANSITION',
    async (user, action, from) => {
      const ctx = setup();
      ctx.prisma.tradeProposal.findFirst.mockResolvedValue(
        proposalRow({ status: from }),
      );
      expect(await codeOf(run(ctx, user, action))).toBe('INVALID_TRANSITION');
      expect(ctx.prisma.tradeProposal.update).not.toHaveBeenCalled();
    },
  );

  it('answers 404 to a non-participant and 409 REVISION_CONFLICT before any transition check', async () => {
    const ctx = setup();
    ctx.prisma.tradeProposal.findFirst.mockResolvedValueOnce(null);
    expect(await codeOf(run(ctx, STRANGER, 'accept'))).toBe(
      'PROPOSAL_NOT_FOUND',
    );
    // revision perimee ET transition interdite : la revision est jugee d'abord (comme le mock)
    ctx.prisma.tradeProposal.findFirst.mockResolvedValueOnce(
      proposalRow({ status: 'rejected', revision: 4 }),
    );
    expect(await codeOf(run(ctx, ME, 'accept', 1))).toBe('REVISION_CONFLICT');
  });

  it.each([
    [
      'the offer is withdrawn',
      {
        offer: {
          status: 'withdrawn',
          quantity: 3,
          item: { userId: OTHER, quantity: 5, card: { ownerId: null } },
        },
      },
    ],
    [
      'the offered quantity dropped',
      {
        offer: {
          status: 'active',
          quantity: 1,
          item: { userId: OTHER, quantity: 5, card: { ownerId: null } },
        },
      },
    ],
    [
      'the owner stock dropped',
      {
        offer: {
          status: 'active',
          quantity: 3,
          item: { userId: OTHER, quantity: 1, card: { ownerId: null } },
        },
      },
    ],
  ])('accept is 409 OFFER_UNAVAILABLE when %s', async (_l, override) => {
    const ctx = setup();
    ctx.prisma.tradeProposal.findFirst.mockResolvedValue(proposalRow(override));
    expect(await codeOf(run(ctx, OTHER, 'accept'))).toBe('OFFER_UNAVAILABLE');
    expect(ctx.prisma.tradeProposal.update).not.toHaveBeenCalled();
  });

  it.each([
    ['the possession was removed', []],
    ['the stock fell below the card quantity', [ownedRow({ quantity: 0 })]],
    ['the finish changed', [ownedRow({ finish: 'normal' })]],
    ['the card changed', [ownedRow({ cardId: 'other-1' })]],
  ])(
    'accept is 409 OFFER_UNAVAILABLE when %s on the requester side',
    async (_l, owned) => {
      const ctx = setup();
      ctx.prisma.tradeProposal.findFirst.mockResolvedValue(
        proposalRow({ cards: [lineRow()] }),
      );
      ctx.prisma.item.findMany.mockResolvedValue(owned);
      expect(await codeOf(run(ctx, OTHER, 'accept'))).toBe('OFFER_UNAVAILABLE');
    },
  );

  it('accepts when both sides still hold what was promised, and writes no stock', async () => {
    const ctx = setup();
    ctx.prisma.tradeProposal.findFirst.mockResolvedValue(
      proposalRow({ cards: [lineRow()] }),
    );
    ctx.prisma.item.findMany.mockResolvedValue([ownedRow()]);
    ctx.prisma.tradeProposal.update.mockResolvedValue(
      proposalRow({ status: 'accepted', revision: 2, cards: [lineRow()] }),
    );

    await expect(run(ctx, OTHER, 'accept')).resolves.toMatchObject({
      status: 'accepted',
    });
    expect(ctx.prisma.item.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: [7] }, userId: ME },
      }),
    );
    expect(Object.keys(ctx.prisma.item)).toEqual(['findMany']);
  });
});

describe('TradeProposalsService.contact', () => {
  const withProfiles = (status: string) => ({
    status,
    requester: { id: ME, username: 'ash', contactMessage: null },
    owner: { id: OTHER, username: 'misty', contactMessage: 'Discord misty#1' },
  });

  it('gives both participants once the proposal is accepted', async () => {
    const { prisma, service } = setup();
    prisma.tradeProposal.findFirst.mockResolvedValue(withProfiles('accepted'));
    await expect(service.contact(ME, PROPOSAL)).resolves.toEqual({
      participants: [
        { profileId: ME, username: 'ash', contactMessage: null },
        {
          profileId: OTHER,
          username: 'misty',
          contactMessage: 'Discord misty#1',
        },
      ],
    });
  });

  it.each(['pending', 'rejected', 'cancelled'])(
    'answers 403 CONTACT_NOT_AVAILABLE when the proposal is %s',
    async (status) => {
      const { prisma, service } = setup();
      prisma.tradeProposal.findFirst.mockResolvedValue(withProfiles(status));
      expect(await codeOf(service.contact(ME, PROPOSAL))).toBe(
        'CONTACT_NOT_AVAILABLE',
      );
    },
  );

  it('answers 404 to a non-participant', async () => {
    const { prisma, service } = setup();
    prisma.tradeProposal.findFirst.mockResolvedValue(null);
    expect(await codeOf(service.contact(STRANGER, PROPOSAL))).toBe(
      'PROPOSAL_NOT_FOUND',
    );
  });
});
