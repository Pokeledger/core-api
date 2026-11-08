import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  CurrentSession,
  SessionGuard,
  type AuthenticatedSession,
} from '../auth-guard';
import {
  BinderFiltersPipe,
  CreateBinderPipe,
  LinkItemPipe,
  MoveItemPipe,
  UpdateBinderPipe,
  type BinderFilters,
  type CreateBinderInput,
  type UpdateBinderInput,
} from './binder-input.pipes';
import { BindersService } from './binders.service';

// Classeurs de l'utilisateur de la session. Aucun `userId` dans l'adresse :
// il vient toujours de la session (RM-SEC-02).
@Controller('binders')
@UseGuards(SessionGuard)
export class BindersController {
  constructor(private readonly bindersService: BindersService) {}

  @Get()
  list(
    @CurrentSession() session: AuthenticatedSession,
    @Query(BinderFiltersPipe) filters: BinderFilters,
  ) {
    return this.bindersService.list(session.userId, filters);
  }

  @Post()
  create(
    @CurrentSession() session: AuthenticatedSession,
    @Body(CreateBinderPipe) input: CreateBinderInput,
  ) {
    return this.bindersService.create(session.userId, input);
  }

  @Get(':binderId')
  findById(
    @CurrentSession() session: AuthenticatedSession,
    @Param('binderId', ParseIntPipe) binderId: number,
  ) {
    return this.bindersService.findById(session.userId, binderId);
  }

  @Put(':binderId')
  update(
    @CurrentSession() session: AuthenticatedSession,
    @Param('binderId', ParseIntPipe) binderId: number,
    @Body(UpdateBinderPipe) input: UpdateBinderInput,
  ) {
    return this.bindersService.update(session.userId, binderId, input);
  }

  @Delete(':binderId')
  remove(
    @CurrentSession() session: AuthenticatedSession,
    @Param('binderId', ParseIntPipe) binderId: number,
  ) {
    return this.bindersService.remove(session.userId, binderId);
  }

  @Get(':binderId/items')
  listItems(
    @CurrentSession() session: AuthenticatedSession,
    @Param('binderId', ParseIntPipe) binderId: number,
  ) {
    return this.bindersService.listItems(session.userId, binderId);
  }

  @Post(':binderId/items')
  linkItem(
    @CurrentSession() session: AuthenticatedSession,
    @Param('binderId', ParseIntPipe) binderId: number,
    @Body(LinkItemPipe) input: { itemId: number },
  ) {
    return this.bindersService.linkItem(session.userId, binderId, input.itemId);
  }

  @Put(':binderId/items/:itemId')
  moveItem(
    @CurrentSession() session: AuthenticatedSession,
    @Param('binderId', ParseIntPipe) binderId: number,
    @Param('itemId', ParseIntPipe) itemId: number,
    @Body(MoveItemPipe) input: { position: number },
  ) {
    return this.bindersService.moveItem(
      session.userId,
      binderId,
      itemId,
      input.position,
    );
  }

  @Delete(':binderId/items/:itemId')
  unlinkItem(
    @CurrentSession() session: AuthenticatedSession,
    @Param('binderId', ParseIntPipe) binderId: number,
    @Param('itemId', ParseIntPipe) itemId: number,
  ) {
    return this.bindersService.unlinkItem(session.userId, binderId, itemId);
  }
}
