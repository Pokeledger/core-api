# Routes HTTP de Core

Routes effectivement enregistrées par `AppModule`, sans préfixe global. L'historique et les statistiques n'ont pas encore de routes dans
ce dépôt ; l'import et l'export sont décrits dans `docs/api-inventaire.md`. Il n'y a pas de route `/auth/*`.

## Accès et conventions

`GET /` et `GET /health/live` sont publics. Toutes les autres routes demandent
`Authorization: Bearer <jeton>`. L'utilisateur des routes métier vient de la
session, jamais de l'URL ou du corps.

Pour les cartes, extensions, possessions et classeurs, Core utilise
`PgSessionLookup` en production et `MockSessionLookup` hors production
(`mock-token-user-a`, `mock-token-user-b`). Pour `POST /catalog/verify` et les
routes `/admin/catalog/sync`, une garde distincte lit `auth.sessions` dans tous
les environnements ; les routes `/admin/*` exigent en outre le rôle `admin`.
Les jetons fictifs ne fonctionnent donc pas automatiquement pour ces routes.

Une session invalide donne `401`, un rôle insuffisant `403`. Les erreurs ont la
forme `{ "statusCode": 400, "code": "VALIDATION_FAILED", "message": "..." }` ;
`errors` peut préciser certains champs invalides. Une ressource appartenant à un
autre utilisateur est masquée par un `404`.

Les identifiants de carte sont des chaînes opaques, par exemple `swsh3-136`.
Les identifiants de possession et de classeur dans les chemins sont des entiers ;
les possessions exposent leur `id` sous forme de chaîne dans les réponses.

## Public

| Méthode et route | Réponse |
| --- | --- |
| `GET /` | `200` : `Hello World!` |
| `GET /health/live` | `200` : `{ "status": "ok" }` ; ne vérifie pas PostgreSQL |

## Catalogue et scan

Les chemins `/catalogue/cards` sont des alias avec les mêmes comportements.

| Méthode et route | Réponse |
| --- | --- |
| `GET /catalog/cards` | `200` : page `{ items, page, pageSize, total }` |
| `GET /catalog/cards/match` | `200` : page de correspondances du scan |
| `GET /catalog/cards/:id` | `200` : carte ; `404 CARD_NOT_FOUND` si absente ou inaccessible |
| `GET /catalogue/cards` | Alias de la liste de cartes |
| `GET /catalogue/cards/match` | Alias de la correspondance du scan |
| `GET /catalogue/cards/:id` | Alias du détail d'une carte |
| `GET /sets` | `200` : `{ items: [{ id, name, printedTotal, supported }] }`, sans pagination |

La liste des cartes accepte `name`, `setId`, `supertype`, `rarity`, `number`,
`nationalPokedexNumber`, `secret`, `type`, `page` et `pageSize`. Les critères
sont combinés ; la pagination vaut par défaut `page=1`, `pageSize=20`, avec un
maximum de 100 éléments par page. `setId=personal` cible les cartes locales.

`GET /catalog/cards/match` accepte uniquement `name`, `collectorNumber`
(`numéro/total`), `pokedexNumber` (entier de 1 à 1500), `page` et `pageSize`.
Sans critère, la page est vide. Le numéro de collection et le numéro Pokédex
sont distincts. Pour compatibilité, `GET /catalog/cards` accepte aussi
`collectorNumber` et `pokedexNumber` ; avec ces paramètres, seuls `name` et la
pagination peuvent les accompagner. Voir les détails de classement dans le
[README](README.md#correspondance-après-un-scan).

`GET /sets` lit les extensions du catalogue local, y compris celles sans carte.
`supported` vaut actuellement toujours `true` : cette valeur ne garantit pas
que toutes les cartes de l'extension sont disponibles.

## Inventaire et photos

Une possession correspond à une carte et une finition (`normal`, `holo` ou
`reverse`). Les quantités sont des entiers de 1 à 2 147 483 647.

| Méthode et route | Corps ou paramètres | Réponse |
| --- | --- | --- |
| `POST /collection/items` | `cardId`, `finish`, `quantity` ; `scanned` facultatif | `201` si créée, `200` si cumulée ; possession résultante |
| `POST /collection/items/local` | `name`, `number`, `setId`, `finish`, `quantity` ; `scanned` facultatif | `201` : possession locale ; nouvelle carte créée uniquement après confirmation d'absence par catalog-sync, carte existante réutilisée sans vérification |
| `GET /collection/items` | Filtres et pagination ci-dessous | `200` : `{ items, page, pageSize, total }` |
| `PATCH /collection/items/:id` | Au moins un de `quantity`, `finish`, `scanned` | `200` : possession résultante ; les finitions identiques sont fusionnées |
| `PUT /collection/items/:id` | `multipart/form-data`, fichier `photo` JPEG ou PNG, 5 Mio maximum | `200` : `{ "updated": true }` |
| `GET /collection/items/:id/photo` | — | `200` : octets de l'image ; `404` si absente ou inaccessible |
| `DELETE /collection/items/:id/photo` | — | `200` : `{ "deleted": true }` |
| `DELETE /collection/items/:id` | — | `200` : `{ "id": "12" }` ; retire aussi les liens aux classeurs |

La liste accepte `name`, `setId`, `supertype`, `rarity`, `number`,
`nationalPokedexNumber`, `secret`, `cardId`, `finish`, `quantity`, `minQuantity`,
`doublesOnly`, `sort`, `page` et `pageSize`. Le tri vaut `name` par défaut et
accepte aussi `set`, `rarity`, `quantity` et `quantity_asc`. La pagination
utilise les mêmes valeurs par défaut et limites que le catalogue.

La photo est envoyée à `PUT /collection/items/:id`, **pas** à
`PUT /collection/items/:id/photo`. Pour les règles de fusion, les filtres,
réponses et erreurs détaillés, voir le [contrat d'inventaire](docs/api-inventaire.md).

## Classeurs

Les classeurs regroupent des possessions sans modifier leurs quantités.
L'inventaire est le classeur virtuel par défaut et n'a pas de `binderId`.

| Méthode et route | Corps ou paramètres | Réponse |
| --- | --- | --- |
| `GET /binders` | `name` facultatif | `200` : classeurs du compte |
| `POST /binders` | `name`, `complete` | `201` : classeur créé |
| `GET /binders/:binderId` | — | `200` : classeur |
| `PUT /binders/:binderId` | Au moins un de `name`, `complete` | `200` : classeur modifié |
| `DELETE /binders/:binderId` | — | `200` : `{ "deleted": true }` ; les possessions restent |
| `GET /binders/:binderId/items` | — | `200` : liens et possessions dans l'ordre manuel |
| `POST /binders/:binderId/items` | `{ "itemId": 12 }` | `201` : lien, ajouté à la fin sans doublon |
| `PUT /binders/:binderId/items/:itemId` | `{ "position": 0 }` | `200` : lien déplacé |
| `DELETE /binders/:binderId/items/:itemId` | — | `200` : `{ "deleted": true }` |

## Objectifs et wishlist

Une wishlist est un objectif de type `wishlist` : il n'y a qu'un seul stock de
cartes recherchées et aucune route `/wishlist`. Contrat lu par l'application :
`docs/api/goals-contract.md` du dépôt `pokeledger-frontend`. Un objectif d'un
autre compte est invisible (`404 GOAL_NOT_FOUND`, comme un objectif inconnu ou
un identifiant illisible).

| Méthode et route | Corps ou paramètres | Réponse |
| --- | --- | --- |
| `GET /goals` | — | `200` : `{ items }`, trié par nom, avec `targetCount`, `progress` et, pour une extension qui a des cartes secrètes, `secretProgress` |
| `GET /goals/missing` | — | `200` : `{ items }` des cartes manquantes de tous les objectifs, une ligne par carte (`missing` le plus grand, `priority` la plus haute, `goalCount`), Haute d'abord puis par nom |
| `GET /goals/:id` | `sort=number` facultatif | `200` : l'objectif avec ses `targets` (`card`, `targetQuantity`, `priority`, `owned`, `isSecret`) ; par nom, ou par extension, numéro puis identifiant avec `sort=number` |
| `POST /goals` | `name`, `kind` (`wishlist`, `set`, `custom`), `setId` (si `set`), `defaultPriority`, `targets` | `201` : l'objectif complet |
| `PATCH /goals/:id` | `name`, `targets` (remplace toute la liste) | `200` : l'objectif complet |
| `DELETE /goals/:id` | — | `200` : `{ "id": "7" }` ; l'inventaire et les autres objectifs ne changent pas |

`progress` et `secretProgress` valent `{ completed, total, acquired, target, missing }` :
cartes atteintes sur cartes comptées, et exemplaires (`acquired` = somme de
`min(possédés, cible)`, `target` = somme des cibles, `missing` = somme de
`max(cible − possédés, 0)`). Les exemplaires de toutes les finitions s'additionnent.
La progression n'est jamais stockée : elle est recalculée à chaque lecture.

Un objectif d'extension reçoit à sa création toutes les cartes actives du set de
base, avec la quantité 1 et `defaultPriority`. Les cartes secrètes sont comptées
à part, dans `secretProgress`, jamais dans `progress`. Une carte dont le caractère
secret est inconnu (`isSecret: null`) compte comme non secrète. Une carte locale reste
listée dans un objectif d'extension mais n'est pas comptée dans `progress` (RM-GOL-10).
Une même carte ne figure qu'une fois par objectif (`DUPLICATE_CARD`). `priority` vaut `high`,
`medium` ou `low`, `targetQuantity` un entier de 1 à 2 147 483 647.

Erreurs de `POST` et `PATCH` : `400 VALIDATION_FAILED` avec `errors: [{ field, code }]`
(`name` : `REQUIRED`, `TOO_LONG` ; `kind` : `INVALID` ; `setId` : `REQUIRED`,
`NOT_FOUND` ; `targets[i].cardId` : `CARD_NOT_FOUND`, `DUPLICATE_CARD` ;
`targets[i].targetQuantity` : `REQUIRED`, `NOT_INTEGER`, `NOT_POSITIVE`,
`TOO_LARGE` ; `targets[i].priority` : `INVALID`). Une carte locale d'un autre
compte est `CARD_NOT_FOUND`.

## Vérification et synchronisation du catalogue

Core passe par Redis et le worker `catalog-sync` ; il ne contacte jamais Cardex.

| Méthode et route | Corps | Réponse |
| --- | --- | --- |
| `POST /catalog/verify` | `{ "type": "card", "id": "swsh3-136" }`, `{ "type": "set", "id": "swsh3" }` ou `{ "type": "card", "criteria": { "setId": "swsh3", "name": "Eevee", "number": "136" } }` | `201` : `{ "status": "found", "id": "..." }`, `{ "status": "absent" }` ou `{ "status": "unavailable" }` |
| `POST /admin/catalog/sync` | `{ "mode": "full" }` ou `{ "mode": "incremental" }` | `202` : `{ "runId": "..." }` |
| `GET /admin/catalog/sync/:id` | — | `200` : état et bilan du travail identifié par `runId` ; `404` si inconnu |

Les champs de vérification sont des textes non vides d'au plus 200 caractères,
sans espaces en bordure ; les identifiants ne peuvent être `.` ni `..`.
`unavailable` est un résultat de vérification et ne signifie pas que la carte
ou l'extension est absente. La lecture d'un travail retourne `id`, `mode`,
`status`, `created_at`, `started_at`, `finished_at`, `counters`, `error` et
`checkpoint`. Les routes administrateur exigent le rôle `admin`.
