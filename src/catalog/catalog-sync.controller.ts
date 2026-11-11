import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AdminRoleGuard, SessionAuthGuard } from '../auth/session-auth.guard';
import {
  CatalogQueueService,
  VerifyRequest,
} from './catalog-queue.service';

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException('Request body must be an object');
  }
  return value as Record<string, unknown>;
}

function text(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 200 &&
    value === value.trim()
  );
}

function id(value: unknown): value is string {
  return text(value) && value !== '.' && value !== '..';
}

function parseVerifyRequest(value: unknown): VerifyRequest {
  const body = record(value);
  if (
    (body.type === 'card' || body.type === 'set') &&
    id(body.id) &&
    body.criteria === undefined
  ) {
    return { type: body.type, id: body.id };
  }
  if (body.type === 'card' && body.id === undefined) {
    const criteria = record(body.criteria);
    if (
      id(criteria.setId) &&
      text(criteria.name) &&
      text(criteria.number)
    ) {
      return {
        type: 'card',
        criteria: {
          setId: criteria.setId,
          name: criteria.name,
          number: criteria.number,
        },
      };
    }
  }
  throw new BadRequestException('Invalid catalog verification target');
}

@Controller('catalog')
@UseGuards(SessionAuthGuard)
export class CatalogVerifyController {
  constructor(private readonly catalogQueue: CatalogQueueService) {}

  @Post('verify')
  verify(@Body() body: unknown) {
    return this.catalogQueue.verify(parseVerifyRequest(body));
  }
}

@Controller('admin/catalog/sync')
@UseGuards(SessionAuthGuard, AdminRoleGuard)
export class CatalogSyncController {
  constructor(private readonly catalogQueue: CatalogQueueService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  sync(@Body() body: unknown) {
    const { mode } = record(body);
    if (mode !== 'full' && mode !== 'incremental') {
      throw new BadRequestException('mode must be full or incremental');
    }
    return this.catalogQueue.enqueueSync(mode);
  }

  @Get(':id')
  async getRun(@Param('id') id: string) {
    const run = await this.catalogQueue.getSyncRun(id);
    if (!run) {
      throw new NotFoundException('Catalog sync run not found');
    }
    return run;
  }
}
