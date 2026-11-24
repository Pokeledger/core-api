import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { SessionGuard } from '../auth-guard';
import { SetFiltersPipe, type SetFilters } from './set-filters.pipe';
import { SetsService } from './sets.service';

@Controller('sets')
@UseGuards(SessionGuard)
export class SetsController {
  constructor(private readonly setsService: SetsService) {}

  @Get()
  findAll(@Query(SetFiltersPipe) filters: SetFilters) {
    return this.setsService.findAll(filters);
  }
}
