import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  StreamableFile,
  UploadedFile,
  Res,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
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
import {
  MAX_ITEM_PHOTO_BYTES,
  PhotoTooLargeFilter,
  validateItemPhoto,
} from './item-photo';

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

  @Put(':id/cover')
  setCover(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.itemsService.setCover(session.userId, id);
  }

  // Contrat Android : partie `image`, rend la possession complete.
  @Put(':id/photo')
  @UseFilters(PhotoTooLargeFilter)
  @UseInterceptors(
    FileInterceptor('image', {
      limits: { fileSize: MAX_ITEM_PHOTO_BYTES + 1, fields: 0 },
    }),
  )
  uploadPhoto(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: { buffer: Buffer; mimetype: string } | undefined,
  ) {
    return this.itemsService.updatePhoto(
      session.userId,
      id,
      validateItemPhoto(file, 'image'),
    );
  }

  // Ancienne route (partie `photo`, reponse `{ updated: true }`), gardee pour les clients
  // existants. Memes verifications et memes erreurs que `PUT :id/photo`.
  @Put(':id')
  @UseFilters(PhotoTooLargeFilter)
  @UseInterceptors(
    FileInterceptor('photo', {
      limits: { fileSize: MAX_ITEM_PHOTO_BYTES + 1, fields: 0 },
    }),
  )
  async updatePhoto(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: { buffer: Buffer; mimetype: string } | undefined,
  ) {
    await this.itemsService.updatePhoto(
      session.userId,
      id,
      validateItemPhoto(file, 'photo'),
    );
    return { updated: true };
  }

  @Get(':id/photo')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async getPhoto(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id', ParseIntPipe) id: number,
  ) {
    const image = await this.itemsService.getPhoto(session.userId, id);
    return new StreamableFile(image.bytes, { type: image.contentType });
  }

  @Delete(':id/photo')
  removePhoto(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.itemsService.removePhoto(session.userId, id);
  }

  @Delete(':id')
  remove(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.itemsService.remove(session.userId, id);
  }
}
