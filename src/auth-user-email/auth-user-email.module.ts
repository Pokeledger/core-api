import { Module } from '@nestjs/common';
import { AuthUserEmailService } from './auth-user-email.service';

@Module({ providers: [AuthUserEmailService], exports: [AuthUserEmailService] })
export class AuthUserEmailModule {}
