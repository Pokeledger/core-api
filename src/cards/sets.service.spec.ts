import { SetsService } from './sets.service';

const set = (id: string, name: string, releaseDate: string | null) => ({
  id,
  name,
  total: 10,
  releaseDate:
    releaseDate === null ? null : new Date(`${releaseDate}T00:00:00Z`),
});

describe('SetsService', () => {
  const findMany = jest.fn();
  const service = new SetsService({ catalogSet: { findMany } } as never);
  const ids = async (filters: Parameters<SetsService['findAll']>[0]) =>
    (await service.findAll(filters)).items.map((s) => s.id);

  beforeEach(() => findMany.mockReset());

  it('exposes the release date as YYYY-MM-DD, or null when the source gave none', async () => {
    findMany.mockResolvedValue([
      set('a', 'Alpha', '2023-03-31'),
      set('b', 'Beta', null),
    ]);

    expect(await service.findAll({ sort: 'name_asc' })).toEqual({
      items: [
        {
          id: 'a',
          name: 'Alpha',
          printedTotal: null,
          total: 10,
          releaseDate: '2023-03-31',
          supported: true,
        },
        {
          id: 'b',
          name: 'Beta',
          printedTotal: null,
          total: 10,
          releaseDate: null,
          supported: true,
        },
      ],
    });
  });

  it('puts the most recent first, unknown dates last, then name, then id', async () => {
    findMany.mockResolvedValue([
      set('z-null', 'Zeta', null),
      set('old', 'Old', '2000-01-01'),
      set('same-2', 'Same', '2020-05-05'),
      set('same-1', 'Same', '2020-05-05'),
      set('same-b', 'banana', '2020-05-05'),
      set('new', 'New', '2024-01-01'),
      set('a-null', 'alpha', null),
    ]);

    expect(await ids({ sort: 'release_date_desc' })).toEqual([
      'new',
      'same-b',
      'same-1',
      'same-2',
      'old',
      'a-null',
      'z-null',
    ]);
  });

  it('sorts by name without regard to case, then by id', async () => {
    findMany.mockResolvedValue([
      set('c', 'beta', null),
      set('b', 'Beta', '2020-01-01'),
      set('a', 'Alpha', null),
    ]);

    expect(await ids({ sort: 'name_asc' })).toEqual(['a', 'b', 'c']);
  });

  it('filters in the database on a case-insensitive substring, escaping LIKE wildcards', async () => {
    findMany.mockResolvedValue([]);

    await service.findAll({ sort: 'name_asc', name: '50%_a' });

    expect(findMany).toHaveBeenCalledWith({
      where: { name: { contains: '50\\%\\_a', mode: 'insensitive' } },
      select: { id: true, name: true, total: true, releaseDate: true },
    });
  });

  it('applies no filter when no name is given', async () => {
    findMany.mockResolvedValue([]);

    await service.findAll({ sort: 'name_asc' });

    expect(findMany).toHaveBeenCalledWith({
      where: {},
      select: { id: true, name: true, total: true, releaseDate: true },
    });
  });
});
