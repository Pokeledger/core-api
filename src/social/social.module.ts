import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { ProfileDirectory } from './profile-directory.service';
import { SocialGraphService } from './social-graph.service';

@Module({
  imports: [PrismaModule],
  providers: [ProfileDirectory, SocialGraphService],
  exports: [ProfileDirectory, SocialGraphService],
})
export class SocialModule {}
