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
import { MAX_INT4 } from '../common/api-errors';
import { integerOf } from '../common/query-params';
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
import { ProfileVisitsService } from './profile-visits.service';
import { ProfilesService } from './profiles.service';
import { profileNotFound } from '../friends/friend-errors';
import {
  PagingQueryPipe,
  SearchQueryPipe,
  UuidParam,
  type Paging,
} from '../friends/friend-input.pipes';
import { PeopleService } from '../friends/people.service';

@Controller('profiles')
@UseGuards(SessionGuard)
export class ProfilesController {
  constructor(
    private readonly profiles: ProfilesService,
    private readonly people: PeopleService,
    private readonly visits: ProfileVisitsService,
  ) {}

  // Recherche par pseudo (P2A26E1-59).
  @Get()
  search(
    @CurrentSession() session: AuthenticatedSession,
    @Query(SearchQueryPipe) query: Paging & { username: string },
  ) {
    return this.people.search(session.userId, query);
  }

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

  @Get(':profileId/binders')
  @Header('Cache-Control', 'private, no-store')
  listVisitedBinders(
    @CurrentSession() session: AuthenticatedSession,
    @Param('profileId', new UuidParam(profileNotFound)) profileId: string,
    @Query(PagingQueryPipe) query: Paging,
  ) {
    return this.visits.listBinders(session.userId, profileId, query);
  }

  @Get(':profileId/binders/:binderId')
  @Header('Cache-Control', 'private, no-store')
  readVisitedBinder(
    @CurrentSession() session: AuthenticatedSession,
    @Param('profileId', new UuidParam(profileNotFound)) profileId: string,
    @Param('binderId') binderId: string,
    @Query(PagingQueryPipe) query: Paging,
  ) {
    return this.visits.readBinder(
      session.userId,
      profileId,
      integerOf(binderId, 'binderId', 1, MAX_INT4),
      query,
    );
  }

  @Get(':profileId/binders/:binderId/entries/:entryId/photo')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async readVisitedPhoto(
    @CurrentSession() session: AuthenticatedSession,
    @Param('profileId', new UuidParam(profileNotFound)) profileId: string,
    @Param('binderId') binderId: string,
    @Param('entryId') entryId: string,
  ) {
    const { bytes, contentType } = await this.visits.readPhoto(
      session.userId,
      profileId,
      integerOf(binderId, 'binderId', 1, MAX_INT4),
      integerOf(entryId, 'entryId', 1, MAX_INT4),
    );
    return new StreamableFile(bytes, { type: contentType });
  }

  // Declaree en dernier : `me` et `avatars/:id` passent avant. Inconnu ou inaccessible : 404.
  @Get(':profileId')
  @Header('Cache-Control', 'private, no-store')
  readPublic(
    @CurrentSession() session: AuthenticatedSession,
    @Param('profileId', new UuidParam(profileNotFound)) profileId: string,
  ) {
    return this.people.read(session.userId, profileId);
  }
}
