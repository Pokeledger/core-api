import { Logger } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { normalizeName, PokemonService } from './pokemon.service';

function setup(numbers: number[]) {
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue(numbers.map((n) => ({ n }))),
  };
  return {
    prisma,
    service: new PokemonService(prisma as unknown as PrismaService),
  };
}

describe('normalizeName', () => {
  it.each([
    ['Flabébé', 'flabebe'],
    ['FLABEBE', 'flabebe'],
    ['Farfetch’d', "farfetch'd"],
    ["Farfetch'd", "farfetch'd"],
    ['Mr. Mime', 'mr. mime'],
    ['Nidoran♀', 'nidoran♀'],
  ])('turns %s into %s', (input, expected) => {
    expect(normalizeName(input)).toBe(expected);
  });
});

describe('PokemonService', () => {
  it('names the species of the catalog by national number, sorted as the catalog gives them', async () => {
    const { service } = setup([1, 25, 133]);

    expect(await service.list({})).toEqual({
      items: [
        { nationalPokedexNumber: 1, name: 'Bulbasaur' },
        { nationalPokedexNumber: 25, name: 'Pikachu' },
        { nationalPokedexNumber: 133, name: 'Eevee' },
      ],
    });
  });

  it('answers an empty list when the catalog has no species', async () => {
    const { service } = setup([]);

    expect(await service.list({})).toEqual({ items: [] });
  });

  it('keeps the species whose name contains the text, without case or accents', async () => {
    const { service } = setup([25, 133, 677, 83]);

    const byName = async (name: string) =>
      (await service.list({ name })).items.map((i) => i.nationalPokedexNumber);

    expect(await byName('EEV')).toEqual([133]);
    expect(await byName('espurr')).toEqual([677]);
    expect(await byName("farfetch'd")).toEqual([83]);
    expect(await byName('farfetch’d')).toEqual([83]);
    expect(await byName('zzz')).toEqual([]);
  });

  it('asks the database for the exact number, and still filters the name (AND)', async () => {
    const { prisma, service } = setup([133]);

    const both = await service.list({
      name: 'pika',
      nationalPokedexNumber: 133,
    });

    expect(both).toEqual({ items: [] });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    const [, number] = prisma.$queryRaw.mock.calls[0] as [unknown, number];
    expect(number).toBe(133);
    expect(
      await service.list({ name: 'eevee', nationalPokedexNumber: 133 }),
    ).toEqual({ items: [{ nationalPokedexNumber: 133, name: 'Eevee' }] });
  });

  it('never invents a name: a number without a known species is left out and reported', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service } = setup([25, 1026, 5000]);

    const result = await service.list({});

    expect(result.items).toEqual([
      { nationalPokedexNumber: 25, name: 'Pikachu' },
    ]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('1026, 5000'));
    warn.mockRestore();
  });
});
