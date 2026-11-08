import { Module } from '@nestjs/common';
import { AuthGuardModule } from '../auth-guard';
import { PrismaModule } from '../prisma/prisma.module';
import { BindersController } from './binders.controller';
import { BindersService } from './binders.service';

@Module({
  imports: [PrismaModule, AuthGuardModule],
  controllers: [BindersController],
  providers: [BindersService],
})
export class BindersModule {}
