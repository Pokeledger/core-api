# Profil du compte connecté · P2A26E1-11

Les routes exigent une session Bearer valide. Dès la première requête authentifiée de
n'importe quelle route protégée (P2A26E1-177), Core crée un profil privé avec le pseudo Auth
comme nom affiché, sans message de contact ni avatar, à la révision `0` : un compte qui n'a
encore ouvert aucun écran social est donc déjà trouvé par pseudo. Le pseudo et l'identifiant
viennent de la session, et le pseudo du profil suit celui de la session. La création est
idempotente et sans course (`INSERT … ON CONFLICT DO NOTHING`). Le garde ne consulte la base
qu'à la première requête d'un compte dans le processus, quand son pseudo change ou toutes les
10 minutes ; une panne de cette création est journalisée et ne fait pas échouer la requête.
`GET /health/live`, les routes publiques et les réponses `401` ne créent rien.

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

La recherche par pseudo et les opérations d’amitié sont décrites dans
[routes.md](../routes.md#amis-et-profils-publics-p2a26e1-59).

## Consultation visiteur (P2A26E1-62)

Routes en lecture seule, avec session Bearer :

- `GET /profiles/{profileId}` renvoie `id`, `username`, `displayName`, `visibility` et `avatarUrl`.
- `GET /profiles/{profileId}/binders?page=1&pageSize=30` renvoie `items`, `page`, `pageSize` et `total`. Les classeurs sont triés par nom puis identifiant.
- `GET /profiles/{profileId}/binders/{binderId}?page=1&pageSize=30` renvoie le nom et les entrées paginées dans l'ordre du propriétaire. Chaque entrée expose la carte catalogue, la finition et le chemin de la photo si disponible.
- `GET /profiles/{profileId}/binders/{binderId}/entries/{entryId}/photo` revérifie les droits et renvoie l'image avec `Cache-Control: private, no-store`. Le client doit résoudre le chemin contre l'URL de Core et transmettre la session à cette route.

Dans un classeur partagé, `photoUrl` est un chemin relatif à la base Core,
par exemple `profiles/00000000-0000-4000-8000-000000000001/binders/3/entries/4/photo`.
La route directe de la possession utilise la base publique Core et peut inclure
`?v=1763553600000` pour distinguer les versions de la photo. La résolution des
URL préserve les paramètres de requête. La session accompagne uniquement les
requêtes de photos vers l’origine Core autorisée. Après suppression de la photo,
une lecture de l’ancienne URL par un compte autorisé renvoie `404 PHOTO_NOT_FOUND`.

Chaque appel vérifie l'accès au profil. Un profil inaccessible renvoie `404 PROFILE_NOT_FOUND`. Le détail d'un classeur absent ou rattaché à un autre profil renvoie `404 BINDER_NOT_FOUND`. Les réponses visiteurs excluent les informations de contact, les identifiants de possession et les données de stock.

La pagination démarre à 1, avec 20 résultats par défaut et 100 au maximum.

Un compte connecté peut consulter un profil public. Pour un profil privé, l'accès est réservé au propriétaire et à ses amis. La visibilité et l’amitié sont relues à chaque page et pour chaque photo. Les seuls agrégats exposés sont les compteurs des classeurs visitables (`cardCount` et `total`). Le stock, les doubles, la valeur et les statistiques privées restent réservés au propriétaire.

## Préférences d'affichage du compte (P2A26E1-200)

Le thème, le mode sombre et la langue suivent le compte d'un téléphone à l'autre. Le compte vient toujours de la
session : aucune route ne lit ni ne modifie les préférences d'un autre compte. Proposition publiée dans P2A26E1-200,
à confirmer par la PO.

| Champ | Valeurs | Défaut |
| --- | --- | --- |
| `theme` | `eevee`, `vaporeon`, `jolteon`, `flareon`, `espeon`, `umbreon`, `leafeon`, `glaceon`, `sylveon` | `eevee` (Évoli par défaut, décision client) |
| `darkMode` | `system`, `light`, `dark` | `system` |
| `language` | `system`, `fr`, `en` | `system` |

- `GET /profiles/me/preferences` renvoie les trois champs. Un compte qui n'a jamais rien enregistré, ancien ou
  nouveau, reçoit les défauts, et rien n'est écrit.
- `PATCH /profiles/me/preferences` modifie seulement les champs envoyés (`{}` ne change rien) et renvoie les trois
  champs. Un champ inconnu (`UNKNOWN_FIELD`) ou une valeur hors liste (`INVALID_VALUE`) donne
  `400 VALIDATION_FAILED`, et rien n'est enregistré. Pas de `revision` : le dernier écrit gagne, ce qui convient à
  un réglage d'affichage (aucune quantité en jeu, RM-ACC-13).
- Stockage : `collection.account_preferences`, une ligne par compte créée au premier `PATCH`, sans clé étrangère
  vers `auth.users`. Les routes existantes, dont `GET /profiles/me`, ne changent pas.
- Priorité proposée côté Android : à la connexion, la valeur du compte remplace la valeur locale ; ensuite, chaque
  changement local est envoyé par `PATCH` (hors ligne : garder le local et renvoyer au retour du réseau).
