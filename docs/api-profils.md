# Profil du compte connecté · P2A26E1-11

Les routes exigent une session Bearer valide. À la première lecture, Core crée un
profil privé avec le pseudo Auth comme nom affiché, sans message de contact ni
avatar, à la révision `0`. Le pseudo et l'identifiant viennent de la session.

| Méthode | Route | Entrée |
| --- | --- | --- |
| GET | `/profiles/me` | Aucune |
| PATCH | `/profiles/me` | `expectedRevision` et au moins un champ modifiable |
| PUT | `/profiles/me/avatar` | Multipart `photo` et `expectedRevision` |
| DELETE | `/profiles/me/avatar` | Paramètre de requête `expectedRevision` |
| GET | `/profiles/avatars/{avatarId}` | Identifiant opaque de la version |

Les quatre premières routes renvoient `200` avec `id`, `username`, `displayName`,
`visibility`, `contactMessage`, `avatarUrl` et `revision`. Le PATCH accepte
`displayName` (1 à 20 points de code Unicode après trim), `visibility` (`private`
ou `public`) et `contactMessage` (500 points de code au plus, vide ou `null`
pour effacer). Les champs omis sont conservés. Une entrée invalide produit
`400 VALIDATION_FAILED`. Une révision périmée produit `409 REVISION_CONFLICT`.
Chaque mutation valide incrémente la révision de façon atomique.

L'avatar reçoit un JPEG carré de 2 048 pixels de côté au maximum et de 5 Mio au
plus. Core décode et réencode l'image sans métadonnées. Le chemin relatif
`avatarUrl` se résout sous l'URL de base de Core. Tout compte authentifié qui
possède ce chemin peut lire l'image, conformément à l'identité visible dans la
recherche sociale. La lecture retourne uniquement le JPEG, avec
`Cache-Control: private, no-store`. Le remplacement ou le retrait efface
l'ancien contenu de la ligne et rend l'ancienne URL inaccessible.

Appliquer la migration Auth `20261118110000_session_username` avant de démarrer
le nouveau Core. Elle peuple le pseudo des sessions existantes et le fournit à
chaque nouvelle session. Core lit toujours uniquement `auth.sessions` dans le
schéma Auth. La migration Core `20261118111000_add_profiles` crée la table dans
le schéma existant `collection`.

Pour vérifier le contrat HTTP sur une base de test migrée, définir
`TEST_DATABASE_URL` et exécuter `npm run test:e2e -- --runInBand profiles-db.e2e-spec`.
La lecture du profil d'un autre compte (`GET /profiles/:profileId`), la recherche par pseudo
et les amis sont décrites dans [routes.md](../routes.md#amis-et-profils-publics-p2a26e1-59).
