
import { Module } from '@nestjs/common';

import { AuthGuardModule } from '../auth-guard';
import { PrismaModule } from '../prisma/prisma.module';

import { WishlistController } from './wishlist.controller';
import { WishlistService } from './wishlist.service';

@Module({
  imports: [PrismaModule, AuthGuardModule],
  controllers: [WishlistController],
  providers: [WishlistService],
})
export class WishlistModule {}
