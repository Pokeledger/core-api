// Test contre un VRAI PostgreSQL : GET /pokemon lit les numeros nationaux du catalogue
// (`catalog.cards.pokedex_numbers`). Ignore tant que TEST_DATABASE_URL n'est pas defini.
//
// Meme preparation que inventory-db.e2e-spec.ts : migration `0_init_catalog` de
// catalog-sync, puis `test/db/catalog-seed.sql`, puis les migrations de ce depot ; puis :
//   TEST_DATABASE_URL=postgresql://... npm run test:db
// Les cartes ajoutees ici (identifiants `pokemon-db-*`) sont retirees a la fin.
import { randomUUID } from 'node:crypto';
import { PokemonService } from '../src/pokemon/pokemon.service';
import { PrismaService } from '../src/prisma/prisma.service';

const describeDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;

describeDb('GET /pokemon against a real PostgreSQL', () => {
  let prisma: PrismaService;
  let pokemon: PokemonService;

  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    prisma = new PrismaService();
    pokemon = new PokemonService(prisma);
    // Une carte retiree (Charizard, 6) et une carte locale (Squirtle, 7) : ni l'une ni
    // l'autre ne rend une espece disponible dans le filtre.
    await prisma.$executeRaw`
      INSERT INTO catalog.cards (id, provider_id, "setId", name, collection_number, pokedex_numbers, rarity, supertype, types, is_secret, status)
      VALUES ('pokemon-db-retired', 'pokemon-db-retired', 'sv1', 'Charizard', '6', ARRAY[6], 'Rare', 'Pokémon', ARRAY['Fire'], false, 'retired')`;
    await prisma.$executeRaw`
      INSERT INTO catalog.cards (id, provider_id, owner_id, name, collection_number, pokedex_numbers, supertype, types, is_secret, status)
      VALUES ('pokemon-db-local', NULL, ${randomUUID()}::uuid, 'Squirtle', '7', ARRAY[7], 'Pokémon', ARRAY['Water'], false, 'active')`;
  });

  afterAll(async () => {
    await prisma.$executeRaw`DELETE FROM catalog.cards WHERE id LIKE 'pokemon-db-%'`;
    await prisma.$disconnect();
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
  });

  it('lists the species of the active official cards with their real names, sorted by number', async () => {
    // Le catalogue de test : Bulbasaur (sv1-1) et deux cartes d'Eevee (swsh3-136 et la
    // secrete swsh3-201, meme numero 133 : une seule ligne).
    expect(await pokemon.list({})).toEqual({
      items: [
        { nationalPokedexNumber: 1, name: 'Bulbasaur' },
        { nationalPokedexNumber: 133, name: 'Eevee' },
      ],
    });
  });

  it('leaves out the species of a retired card and of a local card', async () => {
    const numbers = (await pokemon.list({})).items.map(
      (i) => i.nationalPokedexNumber,
    );

    expect(numbers).not.toContain(6);
    expect(numbers).not.toContain(7);
  });

  it('filters by exact number, by name, and by both at once', async () => {
    expect(await pokemon.list({ nationalPokedexNumber: 133 })).toEqual({
      items: [{ nationalPokedexNumber: 133, name: 'Eevee' }],
    });
    expect(await pokemon.list({ nationalPokedexNumber: 25 })).toEqual({
      items: [],
    });
    expect((await pokemon.list({ name: 'BULB' })).items).toEqual([
      { nationalPokedexNumber: 1, name: 'Bulbasaur' },
    ]);
    expect(
      await pokemon.list({ name: 'bulb', nationalPokedexNumber: 133 }),
    ).toEqual({ items: [] });
  });
});
