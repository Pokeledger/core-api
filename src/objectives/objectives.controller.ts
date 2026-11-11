import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  CurrentSession,
  SessionGuard,
  type AuthenticatedSession,
} from '../auth-guard';
import {
  CreateObjectiveCardPipe,
  UpdateObjectiveCardPipe,
  CreateObjectiveFromSetPipe,
  CreateGoalPipe,
  UpdateGoalPipe,
  type CreateObjectiveFromSetInput,
  type CreateObjectiveCardInput,
  type CreateGoalInput,
  type UpdateObjectiveCardInput,
  type UpdateGoalInput,
} from './objective-input.pipes';
import { ObjectivesService } from './objectives.service';

@Controller('goals')
@UseGuards(SessionGuard)
export class ObjectivesController {
  constructor(private readonly objectivesService: ObjectivesService) {}

  @Get()
  list(@CurrentSession() session: AuthenticatedSession) {
    return this.objectivesService.list(session.userId);
  }

  @Get('missing')
  missing(@CurrentSession() session: AuthenticatedSession) {
    return this.objectivesService.missing(session.userId);
  }

  @Get(':objectiveId')
  findById(
    @CurrentSession() session: AuthenticatedSession,
    @Param('objectiveId', ParseIntPipe) objectiveId: number,
  ) {
    return this.objectivesService.findById(session.userId, objectiveId);
  }

  @Post()
  create(
    @CurrentSession() session: AuthenticatedSession,
    @Body(CreateGoalPipe) input: CreateGoalInput,
  ) {
    return this.objectivesService.create(session.userId, input);
  }

  @Post('from-set/:setId')
  createFromSet(
    @CurrentSession() session: AuthenticatedSession,
    @Param('setId') setId: string,
    @Body(CreateObjectiveFromSetPipe) input: CreateObjectiveFromSetInput,
  ) {
    return this.objectivesService.createFromSet(
      session.userId,
      setId,
      input.binderId,
    );
  }

  @Patch(':objectiveId')
  update(
    @CurrentSession() session: AuthenticatedSession,
    @Param('objectiveId', ParseIntPipe) objectiveId: number,
    @Body(UpdateGoalPipe) input: UpdateGoalInput,
  ) {
    return this.objectivesService.update(session.userId, objectiveId, input);
  }

  @Delete(':objectiveId')
  remove(
    @CurrentSession() session: AuthenticatedSession,
    @Param('objectiveId', ParseIntPipe) objectiveId: number,
  ) {
    return this.objectivesService.remove(session.userId, objectiveId);
  }

  @Post(':objectiveId/cards')
  createCard(
    @CurrentSession() session: AuthenticatedSession,
    @Param('objectiveId', ParseIntPipe) objectiveId: number,
    @Body(CreateObjectiveCardPipe) input: CreateObjectiveCardInput,
  ) {
    return this.objectivesService.createCard(
      session.userId,
      objectiveId,
      input,
    );
  }

  @Patch(':objectiveId/cards/:objectiveCardId')
  updateCard(
    @CurrentSession() session: AuthenticatedSession,
    @Param('objectiveId', ParseIntPipe) objectiveId: number,
    @Param('objectiveCardId', ParseIntPipe) objectiveCardId: number,
    @Body(UpdateObjectiveCardPipe) input: UpdateObjectiveCardInput,
  ) {
    return this.objectivesService.updateCard(
      session.userId,
      objectiveId,
      objectiveCardId,
      input,
    );
  }

  @Delete(':objectiveId/cards/:objectiveCardId')
  removeCard(
    @CurrentSession() session: AuthenticatedSession,
    @Param('objectiveId', ParseIntPipe) objectiveId: number,
    @Param('objectiveCardId', ParseIntPipe) objectiveCardId: number,
  ) {
    return this.objectivesService.removeCard(
      session.userId,
      objectiveId,
      objectiveCardId,
    );
  }
}
