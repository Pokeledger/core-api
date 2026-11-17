import { Module } from '@nestjs/common';
import { AuthGuardModule } from '../auth-guard';
import { PrismaModule } from '../prisma/prisma.module';
import { CatalogVerifier } from './catalog-verifier';
import { createCatalogVerifier } from './catalog-verifier.provider';
import { ItemsController } from './items.controller';
import { ItemsService } from './items.service';
import { ImportsController } from './imports.controller';
import { ImportsService } from './imports.service';
import { ImportHistoryController } from './import-history.controller';
import { InventoryExportController } from './inventory-export.controller';
import { ShelvesController } from './shelves.controller';
import { ShelvesService } from './shelves.service';

@Module({
  imports: [PrismaModule, AuthGuardModule],
  controllers: [
    ItemsController,
    ImportsController,
    ImportHistoryController,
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
  ],
  exports: [ItemsService],
})
export class CollectionModule {}
