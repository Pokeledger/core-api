import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  CurrentSession,
  SessionGuard,
  type AuthenticatedSession,
} from '../auth-guard';
import { friendNotFound, friendRequestNotFound } from './friend-errors';
import {
  DirectionQueryPipe,
  PagingQueryPipe,
  SendRequestPipe,
  UuidParam,
  type Direction,
  type Paging,
} from './friend-input.pipes';
import { FriendsService } from './friends.service';

// Demandes d'ami et amis (P2A26E1-59) : les routes `friend-requests` et `friends` que l'app
// Android appelle (docs/api/trades-contract.md du frontend).
@Controller()
@UseGuards(SessionGuard)
export class FriendsController {
  constructor(private readonly friends: FriendsService) {}

  @Post('friend-requests')
  send(
    @CurrentSession() session: AuthenticatedSession,
    @Body(SendRequestPipe) body: { recipientId: string },
  ) {
    return this.friends.send(session, body.recipientId);
  }

  @Get('friend-requests')
  listRequests(
    @CurrentSession() session: AuthenticatedSession,
    @Query(DirectionQueryPipe) query: Paging & { direction: Direction },
  ) {
    return this.friends.listRequests(session.userId, query);
  }

  @Post('friend-requests/:id/accept')
  @HttpCode(200)
  accept(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id', new UuidParam(friendRequestNotFound)) id: string,
  ) {
    return this.friends.accept(session.userId, id);
  }

  @Post('friend-requests/:id/reject')
  @HttpCode(200)
  reject(
    @CurrentSession() session: AuthenticatedSession,
    @Param('id', new UuidParam(friendRequestNotFound)) id: string,
  ) {
    return this.friends.reject(session.userId, id);
  }

  @Get('friends')
  list(
    @CurrentSession() session: AuthenticatedSession,
    @Query(PagingQueryPipe) query: Paging,
  ) {
    return this.friends.listFriends(session.userId, query);
  }

  @Delete('friends/:profileId')
  remove(
    @CurrentSession() session: AuthenticatedSession,
    @Param('profileId', new UuidParam(friendNotFound)) profileId: string,
  ) {
    return this.friends.removeFriend(session.userId, profileId);
  }
}
