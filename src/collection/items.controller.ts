import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  CurrentSession,
  SessionGuard,
  type AuthenticatedSession,
} from '../auth-guard';
import {
  CreateItemPipe,
  CreateLocalCardPipe,
  ItemFiltersPipe,
  UpdateItemPipe,
  type CreateItemInput,
  type CreateLocalCardInput,
  type ItemFilters,
  type UpdateItemInput,
} from './item-input.pipes';
import { ItemsService } from './items.service';

// « Mon inventaire » : le classeur par defaut, virtuel (RM-BND-09). Chaque
// requete est filtree par l'utilisateur de la session, jamais par un id client
// (RM-SEC-02).
@Controller('collection/items')
@UseGuards(SessionGuard)
export class ItemsController {
  constructor(private readonly itemsService: ItemsService) {}

  // 201 pour une nouvelle possession, 200 pour un cumul : meme corps (contrat Android).
  @Post()
  async add(
    @CurrentSession() session: AuthenticatedSession,
    @Body(CreateItemPipe) input: CreateItemInput,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { item, created } = await this.itemsService.add(
      session.userId,
      input,
    );
    response.status(created ? 201 : 200);
    return item;
  }

  // Carte hors catalogue (RM-CAT-12) : creee seulement si catalog-sync confirme
  // son absence.
  @Post('local')
  addLocal(
    @CurrentSession() session: AuthenticatedSession,
    @Body(CreateLocalCardPipe) input: CreateLocalCardInput,
  ) {
    return this.itemsService.addLocal(session.userId, input);
  }

  @Get()
  list(
    @CurrentSession() session: AuthenticatedSession,
    @Query(ItemFiltersPipe) filters: ItemFilters,
  ) {
    return this.itemsService.list(session.userId, filters);
  }

  @Patch(':id')
  update(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id', ParseIntPipe) id: number,
    @Body(UpdateItemPipe) input: UpdateItemInput,
  ) {
    return this.itemsService.update(session.userId, id, input);
  }

  @Delete(':id')
  remove(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.itemsService.remove(session.userId, id);
  }
}
