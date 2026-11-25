import { Module } from '@nestjs/common';
import {
  CATALOG_QUEUE_EVENTS_TOKEN,
  CATALOG_QUEUE_TOKEN,
  CatalogQueueService,
  createCatalogQueue,
  createCatalogQueueEvents,
} from './catalog-queue.service';
import {
  CatalogSyncController,
  AdminSessionController,
  CatalogVerifyController,
} from './catalog-sync.controller';
import { AdminRoleGuard, SessionAuthGuard } from '../auth/session-auth.guard';
import { PrismaModule } from '../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  controllers: [CatalogSyncController, CatalogVerifyController, AdminSessionController],
  providers: [
    { provide: CATALOG_QUEUE_TOKEN, useFactory: createCatalogQueue },
    {
      provide: CATALOG_QUEUE_EVENTS_TOKEN,
      useFactory: createCatalogQueueEvents,
    },
    CatalogQueueService,
    SessionAuthGuard,
    AdminRoleGuard,
  ],
  exports: [CatalogQueueService],
})
export class CatalogSyncModule {}
