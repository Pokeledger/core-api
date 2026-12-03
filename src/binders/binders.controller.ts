import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Header,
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
  BinderOrderPipe,
  type BinderOrderInput,
  CreateBinderPipe,
  ExpectedRevisionQueryPipe,
  LinkItemPipe,
  MoveItemPipe,
  UpdateBinderPipe,
  type BinderFilters,
  type CreateBinderInput,
  type UpdateBinderInput,
} from './binder-input.pipes';
import { oneOf, rejectUnknownQuery } from '../common/query-params';
import { BINDER_SORTS } from './binder-view';
import { BindersService } from './binders.service';

const VARY = 'X-PokeLedger-Binders-Version';

// Classeurs de l'utilisateur de la session. Aucun `userId` dans l'adresse :
// il vient toujours de la session (RM-SEC-02).
@Controller('binders')
@UseGuards(SessionGuard)
export class BindersController {
  constructor(private readonly bindersService: BindersService) {}

  @Get()
  @Header('Vary', 'X-PokeLedger-Binders-Version')
  list(
    @CurrentSession() session: AuthenticatedSession,
    @Query(BinderFiltersPipe) filters: BinderFilters,
    @Headers('x-pokeledger-binders-version') version?: string,
  ) {
    if (version === '2' || filters.cardId !== undefined) {
      return this.bindersService.listSummaries(session.userId, filters);
    }
    return this.bindersService.list(session.userId, filters);
  }

  @Post()
  @Header('Vary', VARY)
  create(
    @CurrentSession() session: AuthenticatedSession,
    @Body(CreateBinderPipe) input: CreateBinderInput,
    @Headers('x-pokeledger-binders-version') version?: string,
  ) {
    return this.bindersService.create(session.userId, input, {
      v2: version === '2',
    });
  }

  @Get(':binderId')
  @Header('Vary', 'X-PokeLedger-Binders-Version')
  findById(
    @CurrentSession() session: AuthenticatedSession,
    @Param('binderId', ParseIntPipe) binderId: number,
    @Query() query: Record<string, unknown>,
    @Headers('x-pokeledger-binders-version') version?: string,
  ) {
    rejectUnknownQuery(query, ['sort']);
    if (version === '2' || query.sort !== undefined) {
      const sort =
        query.sort === undefined
          ? 'custom'
          : oneOf(query.sort, 'sort', BINDER_SORTS);
      return this.bindersService.readDetail(session.userId, binderId, sort);
    }
    return this.bindersService.findById(session.userId, binderId);
  }

  @Put(':binderId/order')
  saveOrder(
    @CurrentSession() session: AuthenticatedSession,
    @Param('binderId', ParseIntPipe) binderId: number,
    @Body(BinderOrderPipe) input: BinderOrderInput,
  ) {
    return this.bindersService.saveOrder(session.userId, binderId, input);
  }

  @Put(':binderId')
  @Header('Vary', VARY)
  update(
    @CurrentSession() session: AuthenticatedSession,
    @Param('binderId', ParseIntPipe) binderId: number,
    @Body(UpdateBinderPipe) input: UpdateBinderInput,
    @Headers('x-pokeledger-binders-version') version?: string,
  ) {
    return this.bindersService.update(session.userId, binderId, input, {
      v2: version === '2',
    });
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
  @Header('Vary', VARY)
  linkItem(
    @CurrentSession() session: AuthenticatedSession,
    @Param('binderId', ParseIntPipe) binderId: number,
    @Body(LinkItemPipe) input: { itemId: number; expectedRevision?: number },
    @Headers('x-pokeledger-binders-version') version?: string,
  ) {
    return this.bindersService.linkItem(
      session.userId,
      binderId,
      input.itemId,
      // P2A26E1-216 : `expectedRevision` reste valide (400 si mal forme) mais l'ajout ne le
      // compare pas, il ne reecrit pas l'ordre des autres cartes.
      { v2: version === '2' },
    );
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
  @Header('Vary', VARY)
  unlinkItem(
    @CurrentSession() session: AuthenticatedSession,
    @Param('binderId', ParseIntPipe) binderId: number,
    @Param('itemId', ParseIntPipe) itemId: number,
    @Query(ExpectedRevisionQueryPipe) query: { expectedRevision?: number },
    @Headers('x-pokeledger-binders-version') version?: string,
  ) {
    return this.bindersService.unlinkItem(session.userId, binderId, itemId, {
      expectedRevision: query.expectedRevision,
      v2: version === '2',
    });
  }
}
