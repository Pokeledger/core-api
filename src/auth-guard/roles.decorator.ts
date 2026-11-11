import { SetMetadata } from '@nestjs/common';
import type { Role } from './session';

export const ROLES_KEY = 'roles';

// @Roles('admin') sur une route ou un contrôleur : la session doit avoir l'un de ces rôles
// (RM-ACC-15, les routes /admin/* exigent admin).
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
