import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { SessionGuard } from '../auth-guard';
import { PokemonQueryPipe, type PokemonQuery } from './pokemon-query.pipe';
import { PokemonService } from './pokemon.service';

// Route privee, sans pagination : 1025 especes au plus (docs/api/inventory.md du frontend).
@Controller('pokemon')
@UseGuards(SessionGuard)
export class PokemonController {
  constructor(private readonly pokemonService: PokemonService) {}

  @Get()
  list(@Query(PokemonQueryPipe) query: PokemonQuery) {
    return this.pokemonService.list(query);
  }
}
