
import {
  Body,
  Controller,
  Delete,
  Param,
  ParseIntPipe,
  Post,
  UseGuards,
} from '@nestjs/common';

import {
  CurrentSession,
  SessionGuard,
  type AuthenticatedSession,
} from '../auth-guard';

import { WishlistService } from './wishlist.service';
import {
  CreateWishlistPipe,
  type CreateWishlistInput,
} from './wishlist-input.pipe';

@Controller('wishlist')
@UseGuards(SessionGuard)
export class WishlistController {
  constructor(
    private readonly wishlistService: WishlistService,
  ) {}

  @Post()
  create(
    @CurrentSession() session: AuthenticatedSession,
    @Body(CreateWishlistPipe) input: CreateWishlistInput,
  ) {
    return this.wishlistService.create(session.userId, input);
  }

  @Delete(':id')
  remove(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.wishlistService.remove(session.userId, id);
  }
}
