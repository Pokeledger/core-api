import { Module } from '@nestjs/common';
import { AuthGuardModule } from '../auth-guard';
import { PrismaModule } from '../prisma/prisma.module';
import { PokemonController } from './pokemon.controller';
import { PokemonService } from './pokemon.service';

@Module({
  imports: [PrismaModule, AuthGuardModule],
  controllers: [PokemonController],
  providers: [PokemonService],
})
export class PokemonModule {}
