import { Controller, Get, UseGuards } from '@nestjs/common';
import { SessionGuard } from '../auth-guard';
import { SetsService } from './sets.service';

@Controller('sets')
@UseGuards(SessionGuard)
export class SetsController {
  constructor(private readonly setsService: SetsService) {}

  @Get()
  findAll() {
    return this.setsService.findAll();
  }
}
