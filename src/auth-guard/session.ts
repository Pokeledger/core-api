// Ce que Core sait d'une requête authentifiée : qui appelle et avec quel rôle.
// Aucun courriel, aucun mot de passe : Core n'a aucun droit sur auth.users.
export type Role = 'user' | 'admin';

export interface AuthenticatedSession {
  userId: string;
  username: string;
  role: Role;
}
