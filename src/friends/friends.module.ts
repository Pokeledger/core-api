import { Module } from '@nestjs/common';
import { AuthGuardModule } from '../auth-guard';
import { PrismaModule } from '../prisma/prisma.module';
import { SocialModule } from '../social/social.module';
import { FriendsController } from './friends.controller';
import { FriendsService } from './friends.service';
import { PeopleService } from './people.service';

// `PeopleService` est exporte : `GET /profiles` et `GET /profiles/:profileId` vivent dans
// ProfilesController, pour passer apres `profiles/me`.
@Module({
  imports: [PrismaModule, AuthGuardModule, SocialModule],
  controllers: [FriendsController],
  providers: [FriendsService, PeopleService],
  exports: [PeopleService],
})
export class FriendsModule {}
