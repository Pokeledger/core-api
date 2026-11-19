import { Module } from '@nestjs/common';
import { AuthGuardModule } from '../auth-guard';
import { FriendsModule } from '../friends/friends.module';
import { PrismaModule } from '../prisma/prisma.module';
import { SocialModule } from '../social/social.module';
import { ProfileVisitsService } from './profile-visits.service';
import { ProfilesController } from './profiles.controller';
import { ProfilesService } from './profiles.service';

@Module({
  imports: [AuthGuardModule, PrismaModule, FriendsModule, SocialModule],
  controllers: [ProfilesController],
  providers: [ProfilesService, ProfileVisitsService],
})
export class ProfilesModule {}
