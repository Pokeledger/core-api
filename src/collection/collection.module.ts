import { Module } from '@nestjs/common';
import { AuthGuardModule } from '../auth-guard';
import { PrismaModule } from '../prisma/prisma.module';
import { CatalogVerifier, StubCatalogVerifier } from './catalog-verifier';
import { ItemsController } from './items.controller';
import { ItemsService } from './items.service';

@Module({
  imports: [PrismaModule, AuthGuardModule],
  controllers: [ItemsController],
  providers: [
    ItemsService,
    // A remplacer par l'adaptateur Redis (BullMQ) quand son format est approuve.
    { provide: CatalogVerifier, useClass: StubCatalogVerifier },
  ],
  exports: [ItemsService],
})
export class CollectionModule {}
