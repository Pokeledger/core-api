import { Module } from '@nestjs/common';
import { AuthGuardModule } from '../auth-guard';
import { FriendsModule } from '../friends/friends.module';
import { PrismaModule } from '../prisma/prisma.module';
import { SocialModule } from '../social/social.module';
import { PreferencesController } from './preferences.controller';
import { PreferencesService } from './preferences.service';
import { ProfileVisitsService } from './profile-visits.service';
import { ProfilesController } from './profiles.controller';
import { ProfilesService } from './profiles.service';

@Module({
  imports: [AuthGuardModule, PrismaModule, FriendsModule, SocialModule],
  // PreferencesController d'abord : `me/preferences` ne doit jamais tomber sur une route `:profileId`.
  controllers: [PreferencesController, ProfilesController],
  providers: [ProfilesService, ProfileVisitsService, PreferencesService],
})
export class ProfilesModule {}
