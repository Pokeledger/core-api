import { Module } from '@nestjs/common';
import { AuthGuardModule } from '../auth-guard';
import { PrismaModule } from '../prisma/prisma.module';
import { CatalogVerifier } from './catalog-verifier';
import { createCatalogVerifier } from './catalog-verifier.provider';
import { ItemsController } from './items.controller';
import { ItemsService } from './items.service';

@Module({
  imports: [PrismaModule, AuthGuardModule],
  controllers: [ItemsController],
  providers: [
    ItemsService,
    {
      provide: CatalogVerifier,
      useFactory: () => createCatalogVerifier(process.env),
    },
  ],
  exports: [ItemsService],
})
export class CollectionModule {}
