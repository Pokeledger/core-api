import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import type { ProfileDirectory } from '../social/profile-directory.service';
import type { SocialGraphService } from '../social/social-graph.service';
import { TradeOffersService } from './trade-offers.service';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const SESSION = { userId: USER, username: 'ash', role: 'user' as const };
const VISIBLE = { OR: [{ item: { userId: USER } }] };
// Own offers, or an offer whose stock still covers its quantity (one branch per quantity in use).
const STOCK_COVERS_OFFERS_OF = (quantities: number[]) => ({
  OR: [
    { item: { userId: USER } },
    ...quantities.map((quantity) => ({
      quantity,
      item: { quantity: { gte: quantity } },
    })),
  ],
});
// Participant of a proposal aiming at the offer: its requester or its owner.
const PARTICIPANT = {
  proposals: {
    some: { OR: [{ requesterId: USER }, { ownerId: USER }] },
  },
};
const OWNER_ROW = {
  id: USER,
  username: 'ash',
  displayName: 'Ash K.',
  visibility: 'public' as const,
  avatarId: null,
};
const OFFER = '0f1e2d3c-4b5a-4697-8a9b-0c1d2e3f4a5b';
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
const record = (overrides: Record<string, unknown> = {}) => ({
  id: OFFER,
  quantity: 2,
  revision: 1,
  status: 'active',
  owner: OWNER_ROW,
  item: { userId: USER, finish: 'holo', quantity: 5, card: CARD },
  ...overrides,
});

function setup() {
  const prisma = {
    item: { findFirst: jest.fn() },
    tradeOffer: {
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(),
      update: jest.fn(),
    },
    $queryRaw: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn(),
  };
  const social = { visibleOffersWhere: jest.fn().mockResolvedValue(VISIBLE) };
  const profiles = { ensure: jest.fn().mockResolvedValue(undefined) };
  prisma.$transaction.mockImplementation((work: (tx: unknown) => unknown) =>
    work(prisma),
  );
  return {
    prisma,
    social,
    profiles,
    service: new TradeOffersService(
      prisma as unknown as PrismaService,
      social as unknown as SocialGraphService,
      profiles as unknown as ProfileDirectory,
    ),
  };
}

const rejection = (promise: Promise<unknown>) =>
  promise.then(
    () => {
      throw new Error('expected a rejection');
    },
    (error: unknown) => error,
  );
const bodyOf = (error: unknown) =>
  (
    error as ConflictException | NotFoundException | BadRequestException
  ).getResponse() as Record<string, unknown>;

describe('TradeOffersService.create', () => {
  const stock = { id: 7, quantity: 5, card: { ownerId: null } };

  it('declares a possession of the account and answers the offer', async () => {
    const { prisma, profiles, service } = setup();
    prisma.item.findFirst.mockResolvedValue(stock);
    prisma.tradeOffer.findFirst.mockResolvedValue(null);
    prisma.tradeOffer.create.mockResolvedValue(record());

    const view = await service.create(SESSION, { itemId: 7, quantity: 2 });

    expect(prisma.item.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 7, userId: USER } }),
    );
    expect(prisma.tradeOffer.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { itemId: 7, ownerId: USER, quantity: 2 },
      }),
    );
    expect(view).toMatchObject({
      id: OFFER,
      quantity: 2,
      status: 'active',
      revision: 1,
      owner: {
        id: USER,
        username: 'ash',
        displayName: 'Ash K.',
        visibility: 'public',
        avatarUrl: null,
      },
    });
    expect(profiles.ensure).toHaveBeenCalledWith(SESSION);
  });

  it('refuses a possession that is not the account own (ITEM_NOT_FOUND)', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(null);

    const error = await rejection(
      service.create(SESSION, { itemId: 9, quantity: 1 }),
    );

    expect(error).toBeInstanceOf(NotFoundException);
    expect(bodyOf(error)).toMatchObject({ code: 'ITEM_NOT_FOUND' });
    expect(prisma.tradeOffer.create).not.toHaveBeenCalled();
  });

  it('refuses a personal card (LOCAL_CARD_NOT_ALLOWED on itemId)', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue({
      ...stock,
      card: { ownerId: USER },
    });

    const error = await rejection(
      service.create(SESSION, { itemId: 7, quantity: 1 }),
    );

    expect(error).toBeInstanceOf(BadRequestException);
    expect(bodyOf(error)).toMatchObject({
      code: 'VALIDATION_FAILED',
      errors: [{ field: 'itemId', code: 'LOCAL_CARD_NOT_ALLOWED' }],
    });
  });

  it('refuses a quantity above the stock (OFFER_UNAVAILABLE)', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(stock);

    const error = await rejection(
      service.create(SESSION, { itemId: 7, quantity: 6 }),
    );

    expect(error).toBeInstanceOf(ConflictException);
    expect(bodyOf(error)).toMatchObject({ code: 'OFFER_UNAVAILABLE' });
    expect(prisma.tradeOffer.create).not.toHaveBeenCalled();
  });

  it('accepts exactly the whole stock (RM : toutes les copies d une possession)', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(stock);
    prisma.tradeOffer.findFirst.mockResolvedValue(null);
    prisma.tradeOffer.create.mockResolvedValue(record({ quantity: 5 }));

    await expect(
      service.create(SESSION, { itemId: 7, quantity: 5 }),
    ).resolves.toMatchObject({ quantity: 5 });
  });

  it('refuses a second active offer for the same possession', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(stock);
    prisma.tradeOffer.findFirst.mockResolvedValue({ id: OFFER });

    const error = await rejection(
      service.create(SESSION, { itemId: 7, quantity: 1 }),
    );

    expect(bodyOf(error)).toMatchObject({ code: 'OFFER_UNAVAILABLE' });
    expect(prisma.tradeOffer.create).not.toHaveBeenCalled();
  });

  it('turns a duplicate that the database refuses after every retry into OFFER_UNAVAILABLE, never a 500', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(stock);
    prisma.tradeOffer.findFirst.mockResolvedValue(null);
    prisma.tradeOffer.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );

    const error = await rejection(
      service.create(SESSION, { itemId: 7, quantity: 1 }),
    );

    expect(error).toBeInstanceOf(ConflictException);
    expect(bodyOf(error)).toMatchObject({ code: 'OFFER_UNAVAILABLE' });
  });

  it('does not hide another failure behind the 409', async () => {
    const { prisma, service } = setup();
    prisma.item.findFirst.mockResolvedValue(stock);
    prisma.tradeOffer.findFirst.mockResolvedValue(null);
    prisma.tradeOffer.create.mockRejectedValue(new Error('connection lost'));

    await expect(
      service.create(SESSION, { itemId: 7, quantity: 1 }),
    ).rejects.toThrow('connection lost');
  });
});

describe('TradeOffersService.change', () => {
  it('changes the quantity of the own offer and raises the revision', async () => {
    const { prisma, service } = setup();
    prisma.tradeOffer.findFirst.mockResolvedValue(record());
    prisma.tradeOffer.update.mockResolvedValue(
      record({ quantity: 4, revision: 2 }),
    );

    const view = await service.change(SESSION, OFFER, {
      quantity: 4,
      expectedRevision: 1,
    });

    expect(prisma.tradeOffer.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: OFFER, item: { userId: USER } },
      }),
    );
    expect(prisma.tradeOffer.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: OFFER },
        data: { quantity: 4, revision: { increment: 1 } },
      }),
    );
    expect(view).toMatchObject({ quantity: 4, revision: 2 });
  });

  it('answers OFFER_NOT_FOUND for an unknown offer or one of another account', async () => {
    const { prisma, service } = setup();
    prisma.tradeOffer.findFirst.mockResolvedValue(null);

    const error = await rejection(
      service.change(SESSION, OFFER, { quantity: 1, expectedRevision: 1 }),
    );

    expect(error).toBeInstanceOf(NotFoundException);
    expect(bodyOf(error)).toMatchObject({ code: 'OFFER_NOT_FOUND' });
  });

  it('answers REVISION_CONFLICT before anything else when the revision is stale', async () => {
    const { prisma, service } = setup();
    prisma.tradeOffer.findFirst.mockResolvedValue(
      record({ status: 'withdrawn' }),
    );

    const error = await rejection(
      service.change(SESSION, OFFER, { quantity: 99, expectedRevision: 5 }),
    );

    expect(bodyOf(error)).toMatchObject({ code: 'REVISION_CONFLICT' });
    expect(prisma.tradeOffer.update).not.toHaveBeenCalled();
  });

  it('refuses a withdrawn offer and a quantity above the stock (OFFER_UNAVAILABLE)', async () => {
    const { prisma, service } = setup();
    prisma.tradeOffer.findFirst.mockResolvedValueOnce(
      record({ status: 'withdrawn' }),
    );
    const withdrawn = await rejection(
      service.change(SESSION, OFFER, { quantity: 1, expectedRevision: 1 }),
    );
    prisma.tradeOffer.findFirst.mockResolvedValueOnce(record());
    const tooMany = await rejection(
      service.change(SESSION, OFFER, { quantity: 6, expectedRevision: 1 }),
    );

    expect(bodyOf(withdrawn)).toMatchObject({ code: 'OFFER_UNAVAILABLE' });
    expect(bodyOf(tooMany)).toMatchObject({ code: 'OFFER_UNAVAILABLE' });
    expect(prisma.tradeOffer.update).not.toHaveBeenCalled();
  });
});

describe('TradeOffersService.withdraw', () => {
  it('withdraws the offer, answers its id and leaves the possession alone', async () => {
    const { prisma, service } = setup();
    prisma.tradeOffer.findFirst.mockResolvedValue({
      revision: 2,
      status: 'active',
    });

    await expect(service.withdraw(USER, OFFER, 2)).resolves.toEqual({
      id: OFFER,
    });

    expect(prisma.tradeOffer.update).toHaveBeenCalledWith({
      where: { id: OFFER },
      data: { status: 'withdrawn', revision: { increment: 1 } },
    });
    expect(prisma.item.findFirst).not.toHaveBeenCalled();
  });

  it('answers OFFER_NOT_FOUND for an unknown, foreign or already withdrawn offer', async () => {
    const { prisma, service } = setup();
    prisma.tradeOffer.findFirst.mockResolvedValueOnce(null);
    const unknown = await rejection(service.withdraw(USER, OFFER, 1));
    prisma.tradeOffer.findFirst.mockResolvedValueOnce({
      revision: 3,
      status: 'withdrawn',
    });
    const again = await rejection(service.withdraw(USER, OFFER, 3));

    expect(bodyOf(unknown)).toMatchObject({ code: 'OFFER_NOT_FOUND' });
    expect(bodyOf(again)).toMatchObject({ code: 'OFFER_NOT_FOUND' });
    expect(prisma.tradeOffer.update).not.toHaveBeenCalled();
  });

  it('answers REVISION_CONFLICT when the revision is stale', async () => {
    const { prisma, service } = setup();
    prisma.tradeOffer.findFirst.mockResolvedValue({
      revision: 4,
      status: 'active',
    });

    const error = await rejection(service.withdraw(USER, OFFER, 3));

    expect(bodyOf(error)).toMatchObject({ code: 'REVISION_CONFLICT' });
    expect(prisma.tradeOffer.update).not.toHaveBeenCalled();
  });
});

describe('TradeOffersService.list and findById', () => {
  const baseQuery = { page: 1, pageSize: 20 };

  it('lists the visible active offers, newest first, one page at a time', async () => {
    const { prisma, social, service } = setup();
    prisma.tradeOffer.findMany.mockResolvedValue([record()]);
    prisma.tradeOffer.count.mockResolvedValue(41);

    const page = await service.list(SESSION, { page: 3, pageSize: 10 });

    expect(social.visibleOffersWhere).toHaveBeenCalledWith(USER);
    expect(prisma.tradeOffer.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [{ status: 'active' }, VISIBLE, STOCK_COVERS_OFFERS_OF([])],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 20,
        take: 10,
      }),
    );
    expect(page).toMatchObject({ page: 3, pageSize: 10, total: 41 });
    expect(page.items).toHaveLength(1);
  });

  it('keeps an offer of another account only while its stock covers the offered quantity, without any list of ids', async () => {
    const { prisma, service } = setup();
    prisma.$queryRaw.mockResolvedValue([{ quantity: 1 }, { quantity: 3 }]);

    await service.list(SESSION, baseQuery);

    expect(prisma.tradeOffer.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [{ status: 'active' }, VISIBLE, STOCK_COVERS_OFFERS_OF([1, 3])],
        },
      }),
    );
  });

  it('combines every filter by AND', async () => {
    const { prisma, service } = setup();

    await service.list(SESSION, {
      ...baseQuery,
      cardId: 'swsh3-136',
      setId: 'swsh3',
      name: 'eev',
      rarity: 'Rare',
      finish: 'holo',
      nationalPokedexNumber: 133,
      ownerId: OTHER,
      matchesMyWishlist: true,
    });

    const { where } = prisma.tradeOffer.findMany.mock.calls[0][0] as {
      where: { AND: unknown[] };
    };
    expect(where.AND.slice(3)).toEqual([
      {
        item: {
          card: {
            name: { contains: 'eev', mode: 'insensitive' },
            setId: { equals: 'swsh3', mode: 'insensitive' },
            rarity: { equals: 'Rare', mode: 'insensitive' },
            pokedexNumbers: { has: 133 },
          },
        },
      },
      { item: { cardId: 'swsh3-136' } },
      { item: { finish: 'holo' } },
      { item: { userId: OTHER } },
      {
        item: {
          card: {
            objectiveCards: { some: { objective: { userId: USER } } },
          },
        },
      },
    ]);
  });

  it('shows an old offer without profile to its owner with a minimal owner built from the session', async () => {
    const { prisma, service } = setup();
    prisma.tradeOffer.findMany.mockResolvedValue([record({ owner: null })]);

    const page = await service.list(SESSION, baseQuery);

    expect(page.items[0].owner).toEqual({
      id: USER,
      username: 'ash',
      visibility: 'private',
      displayName: 'ash',
      avatarUrl: null,
    });
  });

  it('answers the detail of a visible offer', async () => {
    const { prisma, service } = setup();
    prisma.tradeOffer.findFirst.mockResolvedValue(record());

    await expect(service.findById(SESSION, OFFER)).resolves.toMatchObject({
      id: OFFER,
    });
    expect(prisma.tradeOffer.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { id: OFFER },
            {
              OR: [
                PARTICIPANT,
                {
                  AND: [
                    { status: 'active' },
                    VISIBLE,
                    STOCK_COVERS_OFFERS_OF([]),
                  ],
                },
              ],
            },
          ],
        },
      }),
    );
  });

  it('also reads a withdrawn offer for the requester or the owner of a proposal aiming at it, redacted like any offer', async () => {
    const { prisma, service } = setup();
    prisma.tradeOffer.findFirst.mockResolvedValue(
      record({ status: 'withdrawn' }),
    );

    const view = await service.findById(SESSION, OFFER);

    expect(view).toMatchObject({ id: OFFER, status: 'withdrawn' });
    expect(Object.keys(view).sort()).toEqual([
      'id',
      'offeredCard',
      'owner',
      'quantity',
      'revision',
      'status',
    ]);
    expect(Object.keys(view.offeredCard).sort()).toEqual(['card', 'finish']);
  });

  it('also reads an unavailable offer for a participant of a proposal', async () => {
    const { prisma, service } = setup();
    prisma.tradeOffer.findFirst.mockResolvedValue(
      record({
        item: { userId: OTHER, finish: 'holo', quantity: 1, card: CARD },
      }),
    );

    await expect(service.findById(SESSION, OFFER)).resolves.toMatchObject({
      status: 'unavailable',
    });
  });

  it('answers OFFER_NOT_FOUND for an offer that is not visible', async () => {
    const { prisma, service } = setup();
    prisma.tradeOffer.findFirst.mockResolvedValue(null);

    const error = await rejection(service.findById(SESSION, OFFER));

    expect(error).toBeInstanceOf(NotFoundException);
    expect(bodyOf(error)).toMatchObject({ code: 'OFFER_NOT_FOUND' });
  });
});
