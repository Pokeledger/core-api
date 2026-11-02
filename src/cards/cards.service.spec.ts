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

  it.each([
    [undefined, undefined, 20, 0],
    [2, undefined, 20, 20],
    [2, 1, 1, 1],
    [3, 100, 100, 200],
  ])('fetches page %s with size %s', async (page, pageSize, limit, offset) => {
    const cards = [{ id: 'swsh3-136' }];
    findMany.mockResolvedValue(cards);

    await expect(service.findPage(page, pageSize)).resolves.toEqual(cards);
    expect(findMany).toHaveBeenCalledWith({
      orderBy: { id: 'asc' },
      take: limit,
      skip: offset,
    });
  });

  it.each([0, -1, 1.5, 101, NaN, Infinity])(
    'rejects invalid page size %s without querying',
    async (pageSize) => {
      await expect(service.findPage(1, pageSize)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(findMany).not.toHaveBeenCalled();
    },
  );

  it.each([0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER])(
    'rejects invalid page number %s without querying',
    async (page) => {
      await expect(service.findPage(page)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(findMany).not.toHaveBeenCalled();
    },
  );

  it('returns an empty page when there are no cards', async () => {
    findMany.mockResolvedValue([]);
    await expect(service.findPage(3)).resolves.toEqual([]);
  });

  it('propagates database failures when fetching a page', async () => {
    const error = new Error('Database unavailable');
    findMany.mockRejectedValue(error);
    await expect(service.findPage()).rejects.toBe(error);
  });

  it('fetches a card using its ID', async () => {
    const id = "swsh3-136' OR true --";
    const card = { id };
    findUnique.mockResolvedValue(card);

    await expect(service.findById(id)).resolves.toEqual(card);
    expect(findUnique).toHaveBeenCalledWith({ where: { id } });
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
