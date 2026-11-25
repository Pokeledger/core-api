import { Module } from '@nestjs/common';
import { AuthGuardModule } from '../auth-guard';
import { PrismaModule } from '../prisma/prisma.module';
import { CatalogVerifier } from './catalog-verifier';
import { createCatalogVerifier } from './catalog-verifier.provider';
import {
  CatalogVerifyRateLimiter,
  createCatalogVerifyRateLimiter,
} from './catalog-verify-rate-limiter';
import { ItemsController } from './items.controller';
import { ItemsService } from './items.service';
import { ImportsController } from './imports.controller';
import { ImportsService } from './imports.service';
import { InventoryExportController } from './inventory-export.controller';
import { ShelvesController } from './shelves.controller';
import { ShelvesService } from './shelves.service';

@Module({
  imports: [PrismaModule, AuthGuardModule],
  controllers: [
    ItemsController,
    ImportsController,
    InventoryExportController,
    ShelvesController,
  ],
  providers: [
    ItemsService,
    ImportsService,
    ShelvesService,
    {
      provide: CatalogVerifier,
      useFactory: () => createCatalogVerifier(process.env),
    },
    {
      provide: CatalogVerifyRateLimiter,
      inject: [CatalogVerifier],
      useFactory: (verifier: CatalogVerifier) =>
        createCatalogVerifyRateLimiter(process.env, verifier),
    },
  ],
  exports: [ItemsService, CatalogVerifier, CatalogVerifyRateLimiter],
})
export class CollectionModule {}
