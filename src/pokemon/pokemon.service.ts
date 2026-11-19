import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { PokemonQuery } from './pokemon-query.pipe';
import { POKEMON_SPECIES_NAMES } from './species-names';

// Une espece du catalogue, pour le filtre Pokemon d'Android : son numero national
// (RM-SCN-03) et son nom anglais, comme les cartes (`PokemonDto` du frontend).
export interface PokemonView {
  nationalPokedexNumber: number;
  name: string;
}

// Recherche par nom sans casse, sans accents et sans distinction d'apostrophe :
// `flabebe` trouve Flabébé, `farfetch'd` trouve Farfetch’d.
export function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[‘’ʼ`]/g, "'")
    .toLowerCase();
}

@Injectable()
export class PokemonService {
  private readonly logger = new Logger(PokemonService.name);

  constructor(private readonly prisma: PrismaService) {}

  // Les especes dont le catalogue officiel a au moins une carte active (les cartes
  // locales et les cartes retirees n'en font pas partie), triees par numero. Le
  // numero vient des cartes ; le nom, du referentiel de PokeAPI : une espece sans nom
  // connu n'est jamais inventee, elle est ecartee et signalee dans le journal.
  async list(query: PokemonQuery): Promise<{ items: PokemonView[] }> {
    const wanted =
      query.name === undefined ? undefined : normalizeName(query.name);
    const numbers = await this.catalogNumbers(query.nationalPokedexNumber);

    const unknown: number[] = [];
    const items: PokemonView[] = [];
    for (const nationalPokedexNumber of numbers) {
      const name = POKEMON_SPECIES_NAMES[nationalPokedexNumber - 1];
      if (name === undefined) {
        unknown.push(nationalPokedexNumber);
        continue;
      }
      if (wanted === undefined || normalizeName(name).includes(wanted)) {
        items.push({ nationalPokedexNumber, name });
      }
    }
    if (unknown.length > 0) {
      this.logger.warn(
        `Numeros Pokedex du catalogue absents du referentiel d'especes : ${unknown.slice(0, 20).join(', ')}`,
      );
    }
    return { items };
  }

  private async catalogNumbers(exact: number | undefined): Promise<number[]> {
    const rows =
      exact === undefined
        ? await this.prisma.$queryRaw<Array<{ n: number }>>`
            SELECT DISTINCT unnest(pokedex_numbers) AS n
            FROM catalog.cards
            WHERE status = 'active' AND owner_id IS NULL
            ORDER BY n`
        : await this.prisma.$queryRaw<Array<{ n: number }>>`
            SELECT n FROM (
              SELECT DISTINCT unnest(pokedex_numbers) AS n
              FROM catalog.cards
              WHERE status = 'active' AND owner_id IS NULL
            ) AS numbers
            WHERE n = ${exact}
            ORDER BY n`;
    return rows.map((row) => Number(row.n));
  }
}
