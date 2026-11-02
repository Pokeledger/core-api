import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { CardsService } from './cards.service';

describe('CardsService', () => {
  let service: CardsService;
  const findMany = jest.fn();
  const findUnique = jest.fn();

  beforeEach(async () => {
    findMany.mockReset();
    findUnique.mockReset();
    const module = await Test.createTestingModule({
      providers: [
        CardsService,
        {
          provide: PrismaService,
          useValue: { card: { findMany, findUnique } },
        },
      ],
    }).compile();
    service = module.get(CardsService);
  });

  it('fetches all cards ordered by ID', async () => {
    const cards = Array.from({ length: 25 }, (_, index) => ({
      id: `card-${index}`,
    }));
    findMany.mockResolvedValue(cards);

    await expect(service.findAll()).resolves.toEqual(cards);
    expect(findMany).toHaveBeenCalledWith({
      where: {},
      select: { id: true },
      orderBy: { id: 'asc' },
    });
  });

  it('returns an empty list when there are no cards', async () => {
    findMany.mockResolvedValue([]);
    await expect(service.findAll()).resolves.toEqual([]);
  });

  it.each(['name', 'setId', 'rarity', 'supertype'])(
    'filters by %s without case sensitivity',
    async (filter) => {
      const cards = [{ id: 'card-1' }];
      findMany.mockResolvedValue(cards);

      await expect(service.findAll({ [filter]: 'Example' })).resolves.toEqual(
        cards,
      );
      expect(findMany).toHaveBeenCalledWith({
        where: { [filter]: { equals: 'Example', mode: 'insensitive' } },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
    },
  );

  it('combines scalar filters and matches types case insensitively', async () => {
    findMany.mockResolvedValue([
      { id: 'card-1', types: ['Water', 'Lightning'] },
      { id: 'card-2', types: ['Fire'] },
      { id: 'card-3', types: [] },
    ]);

    await expect(
      service.findAll({ name: 'Pikachu', type: 'LIGHTNING', rarity: '' }),
    ).resolves.toEqual([{ id: 'card-1' }]);
    expect(findMany).toHaveBeenCalledWith({
      where: {
        name: { equals: 'Pikachu', mode: 'insensitive' },
        rarity: { equals: '', mode: 'insensitive' },
      },
      select: { id: true, types: true },
      orderBy: { id: 'asc' },
    });
  });

  it('treats SQL pattern characters as literal filter values', async () => {
    findMany.mockResolvedValue([]);
    await service.findAll({ name: String.raw`a%_\\b` });
    expect(findMany).toHaveBeenCalledWith({
      where: {
        name: { equals: String.raw`a\%\_\\\\b`, mode: 'insensitive' },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
  });

  it('propagates database failures when filtering cards', async () => {
    const error = new Error('Database unavailable');
    findMany.mockRejectedValue(error);
    await expect(service.findAll({ type: 'Fire' })).rejects.toBe(error);
  });

  it('propagates database failures when fetching cards', async () => {
    const error = new Error('Database unavailable');
    findMany.mockRejectedValue(error);
    await expect(service.findAll()).rejects.toBe(error);
  });

  it('fetches a card using its ID', async () => {
    const id = "swsh3-136' OR true --";
    const card = { id };
    findUnique.mockResolvedValue(card);

    await expect(service.findById(id)).resolves.toEqual(card);
    expect(findUnique).toHaveBeenCalledWith({
      where: { id },
      select: { id: true },
    });
  });

  it('rejects invalid IDs without querying', async () => {
    await expect(service.findById('..')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('reports a missing card', async () => {
    findUnique.mockResolvedValue(null);
    await expect(service.findById('missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('propagates database failures', async () => {
    const error = new Error('Database unavailable');
    findUnique.mockRejectedValue(error);
    await expect(service.findById('card')).rejects.toBe(error);
  });
});
