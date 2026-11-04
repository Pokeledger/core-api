import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import {
  BinderCardFiltersPipe,
  BinderFiltersPipe,
} from './binder-filters.pipe';
import { BindersController } from './binders.controller';
import { BindersRouteEnabledGuard } from './binders-route-enabled.guard';
import { BindersService } from './binders.service';

@Module({
  imports: [PrismaModule],
  controllers: [BindersController],
  providers: [
    BindersService,
    BindersRouteEnabledGuard,
    BinderFiltersPipe,
    BinderCardFiltersPipe,
  ],
})
export class BindersModule {}
