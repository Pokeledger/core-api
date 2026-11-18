import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Patch,
  Put,
  Query,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  CurrentSession,
  SessionGuard,
  type AuthenticatedSession,
} from '../auth-guard';
import {
  avatarBytes,
  expectedRevision,
  MAX_AVATAR_BYTES,
  profilePatch,
} from './profile-input';
import { ProfilesService } from './profiles.service';

@Controller('profiles')
@UseGuards(SessionGuard)
export class ProfilesController {
  constructor(private readonly profiles: ProfilesService) {}

  @Get('me')
  @Header('Cache-Control', 'private, no-store')
  read(@CurrentSession() session: AuthenticatedSession) {
    return this.profiles.read(session);
  }

  @Patch('me')
  update(
    @CurrentSession() session: AuthenticatedSession,
    @Body() body: unknown,
  ) {
    const { revision, changes } = profilePatch(body);
    return this.profiles.update(session, revision, changes);
  }

  @Put('me/avatar')
  @UseInterceptors(
    FileInterceptor('photo', {
      limits: {
        fileSize: MAX_AVATAR_BYTES + 1,
        files: 1,
        fields: 1,
        fieldSize: 32,
      },
    }),
  )
  async putAvatar(
    @CurrentSession() session: AuthenticatedSession,
    @Body('expectedRevision') revision: unknown,
    @UploadedFile() photo: { buffer: Buffer; mimetype: string } | undefined,
  ) {
    return this.profiles.setAvatar(
      session,
      expectedRevision(revision),
      await avatarBytes(photo),
    );
  }

  @Delete('me/avatar')
  removeAvatar(
    @CurrentSession() session: AuthenticatedSession,
    @Query('expectedRevision') revision: unknown,
  ) {
    return this.profiles.removeAvatar(session, expectedRevision(revision));
  }

  @Get('avatars/:avatarId')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async getAvatar(
    @Param('avatarId', new ParseUUIDPipe({ version: '4' })) avatarId: string,
  ) {
    const bytes = await this.profiles.readAvatar(avatarId);
    return new StreamableFile(bytes, { type: 'image/jpeg' });
  }
}
