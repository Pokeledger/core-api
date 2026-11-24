import {
  Body,
  Controller,
  Get,
  Header,
  Patch,
  UseGuards,
} from '@nestjs/common';
import {
  CurrentSession,
  SessionGuard,
  type AuthenticatedSession,
} from '../auth-guard';
import { preferencesPatch } from './preferences-input';
import { PreferencesService } from './preferences.service';

// P2A26E1-200 : contrat dans docs/api/profile-contract.md (frontend), § Préférences.
@Controller('profiles/me/preferences')
@UseGuards(SessionGuard)
export class PreferencesController {
  constructor(private readonly preferences: PreferencesService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  read(@CurrentSession() session: AuthenticatedSession) {
    return this.preferences.read(session);
  }

  @Patch()
  @Header('Cache-Control', 'private, no-store')
  update(
    @CurrentSession() session: AuthenticatedSession,
    @Body() body: unknown,
  ) {
    return this.preferences.update(session, preferencesPatch(body));
  }
}
