import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  BinderCardFiltersPipe,
  BinderFiltersPipe,
} from './binder-filters.pipe';
import { BinderBodyPipe } from './binder-body.pipe';
import type { BinderCardFilters, BinderFilters } from './binder-filters.pipe';
import { BindersRouteEnabledGuard } from './binders-route-enabled.guard';
import { BindersService } from './binders.service';
import type {
  CreateBinderCardInput,
  CreateCardStateInput,
  CreateBinderInput,
  ManualBinderCardInput,
  UpdateCardStateInput,
  UpdateBinderCardInput,
  UpdateBinderInput,
} from './binders.service';

@Controller()
@UseGuards(BindersRouteEnabledGuard)
export class BindersController {
  constructor(private readonly bindersService: BindersService) {}

  @Get(':userId/binder')
  findAll(
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Query(BinderFiltersPipe) filters: BinderFilters,
  ) {
    return this.bindersService.findAllByUser(userId, filters);
  }

  @Get(':userId/binder/:binderId')
  findById(
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Param('binderId', ParseIntPipe) binderId: number,
  ) {
    return this.bindersService.findById(userId, binderId);
  }

  @Get('binder/:binderId/cards')
  findCards(
    @Param('binderId', ParseIntPipe) binderId: number,
    @Query(BinderCardFiltersPipe) filters: BinderCardFilters,
  ) {
    return this.bindersService.findCards(binderId, filters);
  }

  @Get('binder/:binderId/cards/:binderCardId')
  findCard(
    @Param('binderId', ParseIntPipe) binderId: number,
    @Param('binderCardId', ParseIntPipe) binderCardId: number,
  ) {
    return this.bindersService.findCard(binderId, binderCardId);
  }

  @Post(':userId/binder')
  create(
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Body(new BinderBodyPipe(['name', 'complete']))
    input: CreateBinderInput,
  ) {
    return this.bindersService.create(userId, input);
  }

  @Post('binder/:binderId/cards')
  addCard(
    @Param('binderId', ParseIntPipe) binderId: number,
    @Body(
      new BinderBodyPipe(['cardId', 'scanned', 'quantity', 'state', 'states'], {
        states: ['state', 'quantity'],
      }),
    )
    input: CreateBinderCardInput,
  ) {
    return this.bindersService.addCard(binderId, input);
  }

  @Post('binder/:binderId/manual-cards')
  addManualCard(
    @Param('binderId', ParseIntPipe) binderId: number,
    @Body(
      new BinderBodyPipe(
        ['name', 'setName', 'number', 'scanned', 'quantity', 'state', 'states'],
        { states: ['state', 'quantity'] },
      ),
    )
    input: ManualBinderCardInput,
  ) {
    return this.bindersService.addManualCard(binderId, input);
  }

  @Put(':userId/binder/:binderId')
  update(
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Param('binderId', ParseIntPipe) binderId: number,
    @Body(new BinderBodyPipe(['name', 'complete']))
    input: UpdateBinderInput,
  ) {
    return this.bindersService.update(userId, binderId, input);
  }

  @Put('binder/:binderId/cards/:binderCardId')
  updateCard(
    @Param('binderId', ParseIntPipe) binderId: number,
    @Param('binderCardId', ParseIntPipe) binderCardId: number,
    @Body(new BinderBodyPipe(['scanned', 'quantity']))
    input: UpdateBinderCardInput,
  ) {
    return this.bindersService.updateCard(binderId, binderCardId, input);
  }

  @Post('binder/:binderId/cards/:binderCardId/states')
  addCardState(
    @Param('binderId', ParseIntPipe) binderId: number,
    @Param('binderCardId', ParseIntPipe) binderCardId: number,
    @Body(new BinderBodyPipe(['state', 'quantity']))
    input: CreateCardStateInput,
  ) {
    return this.bindersService.addCardState(binderId, binderCardId, input);
  }

  @Put('binder/:binderId/cards/:binderCardId/states/:cardStateId')
  updateCardState(
    @Param('binderId', ParseIntPipe) binderId: number,
    @Param('binderCardId', ParseIntPipe) binderCardId: number,
    @Param('cardStateId', ParseIntPipe) cardStateId: number,
    @Body(new BinderBodyPipe(['state', 'quantity']))
    input: UpdateCardStateInput,
  ) {
    return this.bindersService.updateCardState(
      binderId,
      binderCardId,
      cardStateId,
      input,
    );
  }

  @Delete('binder/:binderId/cards/:binderCardId/states/:cardStateId')
  removeCardState(
    @Param('binderId', ParseIntPipe) binderId: number,
    @Param('binderCardId', ParseIntPipe) binderCardId: number,
    @Param('cardStateId', ParseIntPipe) cardStateId: number,
  ) {
    return this.bindersService.removeCardState(
      binderId,
      binderCardId,
      cardStateId,
    );
  }

  @Delete(':userId/binder/:binderId')
  remove(
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Param('binderId', ParseIntPipe) binderId: number,
  ) {
    return this.bindersService.remove(userId, binderId);
  }

  @Delete('binder/:binderId/cards/:binderCardId')
  removeCard(
    @Param('binderId', ParseIntPipe) binderId: number,
    @Param('binderCardId', ParseIntPipe) binderCardId: number,
  ) {
    return this.bindersService.removeCard(binderId, binderCardId);
  }
}
