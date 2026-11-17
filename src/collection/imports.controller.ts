import {
  Body,
  Catch,
  Controller,
  HttpCode,
  Param,
  ParseUUIDPipe,
  PayloadTooLargeException,
  Post,
  UploadedFile,
  UseGuards,
  UseFilters,
  UseInterceptors,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import {
  CurrentSession,
  SessionGuard,
  type AuthenticatedSession,
} from '../auth-guard';
import { ImportsService, MAX_IMPORT_BYTES } from './imports.service';

@Catch(PayloadTooLargeException)
class ImportSizeFilter implements ExceptionFilter {
  catch(error: PayloadTooLargeException, host: ArgumentsHost) {
    const body = error.getResponse();
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(413)
      .json({
        statusCode: 413,
        code: 'IMPORT_TOO_LARGE',
        message: error.message,
        ...(typeof body === 'object' ? body : {}),
      });
  }
}

@Controller('collection/imports')
@UseGuards(SessionGuard)
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  @Post(':importId/confirm')
  @HttpCode(200)
  confirm(
    @CurrentSession() session: AuthenticatedSession,
    @Param('importId', new ParseUUIDPipe()) importId: string,
    @Body() body: unknown,
  ) {
    return this.imports.confirm(session.userId, importId, body);
  }

  @Post('preview')
  @UseFilters(ImportSizeFilter)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        fileSize: MAX_IMPORT_BYTES + 1,
        files: 1,
        fields: 1,
        fieldSize: 64,
      },
    }),
  )
  preview(
    @CurrentSession() session: AuthenticatedSession,
    @Body('format') format: unknown,
    @UploadedFile() file: { buffer: Buffer } | undefined,
  ) {
    return this.imports.preview(session.userId, format, file?.buffer);
  }
}
