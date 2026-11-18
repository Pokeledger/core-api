import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  CurrentSession,
  SessionGuard,
  type AuthenticatedSession,
} from '../auth-guard';
import {
  CreateGoalPipe,
  GoalIdPipe,
  GoalSortPipe,
  UpdateGoalPipe,
  type CreateGoalInput,
  type UpdateGoalInput,
} from './goal-input.pipes';
import type { GoalSort } from './goal-view';
import { GoalsService } from './goals.service';

// Objectifs et wishlist : les six routes que lit l'application (docs/api/goals-contract.md
// du frontend). Une wishlist est un objectif de type `wishlist`, sans route a part.
@Controller('goals')
@UseGuards(SessionGuard)
export class GoalsController {
  constructor(private readonly goalsService: GoalsService) {}

  @Get()
  list(@CurrentSession() session: AuthenticatedSession) {
    return this.goalsService.list(session.userId);
  }

  // Avant `:id`, sinon `missing` serait lu comme un identifiant.
  @Get('missing')
  missing(@CurrentSession() session: AuthenticatedSession) {
    return this.goalsService.missing(session.userId);
  }

  @Get(':id')
  findById(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id', GoalIdPipe) id: number,
    @Query(GoalSortPipe) sort: GoalSort | undefined,
  ) {
    return this.goalsService.findById(session.userId, id, sort);
  }

  @Post()
  create(
    @CurrentSession() session: AuthenticatedSession,
    @Body(CreateGoalPipe) input: CreateGoalInput,
  ) {
    return this.goalsService.create(session.userId, input);
  }

  @Patch(':id')
  update(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id', GoalIdPipe) id: number,
    @Body(UpdateGoalPipe) input: UpdateGoalInput,
  ) {
    return this.goalsService.update(session.userId, id, input);
  }

  @Delete(':id')
  remove(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id', GoalIdPipe) id: number,
  ) {
    return this.goalsService.remove(session.userId, id);
  }
}
