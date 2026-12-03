# Routes HTTP de Core

Routes effectivement enregistrées par `AppModule`, sans préfixe global. L'import et l'export sont décrits
dans `docs/api-inventaire.md`. Il n'y a pas de route `/auth/*`.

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
| `GET /catalog/cards` | `200` : page `{ items, page, pageSize, total }` ; `429` si la recherche précise dépasse 30 vérifications Cardex par minute et par compte (en-tête `Retry-After`) |
| `GET /catalog/cards/match` | `200` : page de correspondances du scan |
| `GET /catalog/cards/:id` | `200` : carte ; `404 CARD_NOT_FOUND` si absente ou inaccessible |
| `GET /catalogue/cards` | Alias de la liste de cartes |
| `GET /catalogue/cards/match` | Alias de la correspondance du scan |
| `GET /catalogue/cards/:id` | Alias du détail d'une carte |
| `GET /catalog/rarities` | `200` avec `{ items: [{ name, rank }] }`, sans pagination |
| `GET /sets` | `200` : `{ items: [{ id, name, printedTotal, total, releaseDate, supported }] }`, sans pagination |
| `GET /pokemon` | `200` : `{ items: [{ nationalPokedexNumber, name }] }`, trié par numéro, sans pagination |

La liste des cartes accepte `name`, `setId`, `supertype`, `rarity`, `number`,
`nationalPokedexNumber`, `secret`, `type`, `finish`, `sort`, `page` et `pageSize`. Les critères
sont combinés ; la pagination vaut par défaut `page=1`, `pageSize=20`, avec un
maximum de 100 éléments par page. `setId=personal` cible les cartes locales.
`finish` (`normal`, `holo` ou `reverse`) garde les cartes offertes dans cette finition
(`availableFinishes` la contient). `number` est le numéro imprimé de la carte, sans le total,
en égalité sans casse. Les zéros initiaux sont ignorés pour les numéros entièrement
numériques (`1` et `001` sont équivalents). `sort` vaut `relevance` (défaut) ou `name_asc` (nom sans casse, puis
identifiant) ; sans `sort`, l'ordre est naturel : extension, puis numéro de collection
numérique (2 avant 10), puis identifiant. Une valeur invalide donne `400`. Chaque carte du
catalogue porte `isSecret` (`true`, `false` ou `null` si le fournisseur ne le dit pas).

`GET /catalog/rarities` liste les raretés filtrables des cartes officielles
actives. Les variantes de casse sont regroupées. Les valeurs absentes,
vides ou entourées d’espaces sont omises. Le rang croissant place les
raretés les plus rares d’abord, puis les raretés non classées par nom.
Chaque `name` est utilisable dans le filtre `rarity`, qui compare les noms
par égalité sans distinction de casse, comme le catalogue Android simulé.
`Rare`, `Rare Holo` et `Rare Holo VMAX` sont donc trois choix distincts.

Recherche précise vérifiée auprès de Cardex : quand `GET /catalog/cards`, à la
page 1, ne trouve aucune carte et que `setId`, `name` et `number` sont tous
fournis (non vides), Core demande à `catalog-sync` de vérifier la carte chez
Cardex (3 s au plus), puis refait la même recherche une seule fois. `absent`
rend la page vide `200` comme avant ; une panne, un quota ou un délai rend
`503` (jamais une page vide). Aucune vérification pour une autre page, une
recherche avec résultat, le scan (`collectorNumber`, `pokedexNumber`) ni
`GET /catalog/cards/match`. Le format de réponse ne change pas.

`GET /catalog/cards/match` accepte uniquement `name`, `collectorNumber`
(`numéro/total`), `pokedexNumber` (entier de 1 à 1500), `page` et `pageSize`.
Sans critère, la page est vide. Le numéro de collection et le numéro Pokédex
sont distincts. Pour compatibilité, `GET /catalog/cards` accepte aussi
`collectorNumber` et `pokedexNumber` ; avec ces paramètres, seuls `name` et la
pagination peuvent les accompagner. Voir les détails de classement dans le
[README](README.md#correspondance-après-un-scan).

`GET /pokemon` liste les espèces dont le catalogue officiel a au moins une carte
active : les cartes locales et les cartes retirées ne comptent pas. Il accepte
`name` (le nom contient le texte, sans casse ni accents : `flabebe` trouve
Flabébé) et `nationalPokedexNumber` (numéro exact, de 1 à 2 147 483 647), combinés
par ET. Une valeur vide, répétée ou invalide, et un paramètre inconnu, donnent
`400 VALIDATION_FAILED`. Le numéro vient de `catalog.cards.pokedex_numbers`
(RM-SCN-03 : il identifie une espèce). Le nom est le nom anglais de l'espèce
(« Eevee », pas « Eevee ex ») : Cardex n'a aucune route d'espèces, les noms viennent
de PokeAPI et sont versionnés dans `src/pokemon/species-names.ts`, généré par
`scripts/generate-pokemon-species.mjs`. Un numéro du catalogue sans nom connu n'est
jamais inventé : l'espèce est écartée et signalée dans le journal.

`GET /sets` lit les extensions du catalogue local, y compris celles sans carte.
`supported` vaut actuellement toujours `true` : cette valeur ne garantit pas
que toutes les cartes de l'extension sont disponibles. `releaseDate` est une date
`AAAA-MM-JJ`, ou `null` quand la source n'en donne pas (`catalog.sets.release_date`).
Paramètres facultatifs : `name` (le nom contient le texte, sans casse) et `sort` =
`release_date_desc` (défaut : les plus récentes d'abord, dates inconnues à la fin) ou
`name_asc` ; à critère égal, le nom (sans casse) puis l'`id` départagent. Une valeur
vide, répétée ou invalide, et un paramètre inconnu, donnent `400 VALIDATION_FAILED`.

## Inventaire et photos

Une possession correspond à une carte et une finition (`normal`, `holo` ou
`reverse`). Les quantités sont des entiers de 1 à 2 147 483 647.

| Méthode et route | Corps ou paramètres | Réponse |
| --- | --- | --- |
| `POST /collection/items` | `cardId`, `finish`, `quantity` ; `scanned` facultatif | `201` si créée, `200` si cumulée ; possession résultante ; `429` si la carte est absente de la base et que le compte dépasse 30 vérifications Cardex par minute (en-tête `Retry-After`) |
| `POST /collection/items/local` | `name`, `number`, `setId`, `finish`, `quantity` ; `scanned` facultatif | `201` : possession locale ; nouvelle carte créée uniquement après confirmation d'absence par catalog-sync, carte existante réutilisée sans vérification ; `429` au-delà de 30 vérifications Cardex par minute et par compte (en-tête `Retry-After`) |
| `GET /collection/items` | Filtres et pagination ci-dessous | `200` : `{ items, page, pageSize, total }` |
| `GET /collection/sets` | `page`, `pageSize` ; filtres `name`, `rarity`, `finish`, `nationalPokedexNumber`, `quantity`, `minQuantity` ; `sort` (`name`, `cards`, `cards_asc`) | `200` : `{ items, page, pageSize, total }`, une ligne par extension |
| `GET /collection/summary` | Filtres `name`, `setId`, `rarity`, `finish`, `nationalPokedexNumber`, `quantity`, `minQuantity` | `200` : `{ copies, distinctCards, duplicates }` |
| `PATCH /collection/items/:id` | Au moins un de `quantity`, `finish`, `scanned` | `200` : possession résultante ; les finitions identiques sont fusionnées |
| `PUT /collection/items/:id/photo` | `multipart/form-data`, partie `image` JPEG, PNG ou WebP (type vérifié dans les octets), 5 Mio maximum | `200` : possession complète avec `photoUrl` ; `400` partie absente, `404` `ITEM_NOT_FOUND`, `413` `PHOTO_TOO_LARGE`, `415` `UNSUPPORTED_MEDIA_TYPE` |
| `PUT /collection/items/:id` | Ancienne route, dépréciée : partie `photo`, mêmes règles | `200` : `{ "updated": true }` |
| `GET /collection/items/:id/photo` | — | `200` : octets de l'image ; `404` si absente ou inaccessible |
| `DELETE /collection/items/:id/photo` | — | `200` : possession complète, `photoUrl: null` ; `404` `ITEM_NOT_FOUND` |
| `DELETE /collection/items/:id` | — | `200` : `{ "id": "12" }` ; retire aussi les liens aux classeurs |

La liste accepte `name`, `setId`, `supertype`, `rarity`, `number`,
`nationalPokedexNumber`, `secret`, `cardId`, `finish`, `quantity`, `minQuantity`,
`doublesOnly`, `sort`, `page` et `pageSize`. Le tri vaut `name` par défaut et
accepte aussi `set`, `rarity`, `quantity` et `quantity_asc`. La pagination
utilise les mêmes valeurs par défaut et limites que le catalogue.

`GET /collection/sets` répond une ligne par extension (`setId` et `setName` absents pour les cartes
personnelles, placées en dernier), paginée **par extension**, avec `cardCount` (cartes, pas possessions) et
`items` : les possessions des 10 premières cartes par numéro de collection. `sort=cards` (ou `cards_asc`)
classe les extensions par nombre de cartes possédées, puis par nom. `GET /collection/summary` compte toute
la collection filtrée, jamais une page. Les deux routes refusent (`400`) un paramètre qui ne leur
s'applique pas (`setId` et `cardId` pour les rayons ; `page`, `pageSize`, `sort` et `cardId` pour le
résumé). Contrat : [contrat d'inventaire](docs/api-inventaire.md).

Toute possession porte `photoUrl` (`null` sans photo, sinon le chemin relatif de `GET …/photo?v=<date>`,
sans `/` initial, relatif à l'adresse de Core comme les photos des classeurs partagés). Pour les règles de fusion, les filtres,
réponses et erreurs détaillés, voir le [contrat d'inventaire](docs/api-inventaire.md).

## Historique

Lecture seule : aucune route n'écrit, ne restaure ni ne supprime un événement (RM-HIS-06).
Chaque ajout, retrait ou correction validé écrit un événement dans la même transaction que
la mutation (RM-HIS-03). Un compte ne voit que ses événements.

| Méthode et route | Paramètres | Réponse |
| --- | --- | --- |
| `GET /history/events` | `limit` (1 à 50, défaut 20), `cursor`, `type` (`acquisition`, `removal`, `correction`, `import`), `order` (`desc` par défaut, ou `asc`) | `200` : `{ items, nextCursor }` ; `400 INVALID_QUERY` ; `400 INVALID_CURSOR` |

Un événement porte `id`, `type`, `occurredAt` (ISO 8601 UTC), `card` (`id`, `name`,
`setName`, `number`), `finish`, `quantityDelta` (signée) et, pour une correction de
finition, `previousFinish` (la `quantityDelta` est alors la quantité déplacée, positive).
Une `acquisition` porte aussi `scanned` (booléen, P2A26E1-201) : `true` si cet ajout a été déclaré
fait depuis un scan (`scanned: true` dans `POST /collection/items` ou `/local`), `false` pour un ajout
manuel, un client qui omet le champ ou un événement antérieur au marqueur. Absent des autres types.
L'ordre est `occurredAt` puis `id`, dans le sens de `order` ; `nextCursor` est `null` sur la
dernière page. Le curseur est opaque et ne vaut que pour le `type` et l'`order` de la
requête qui l'a donné. Une modification qui ne change ni la quantité ni la finition (par exemple `scanned` seul) n'écrit
aucun événement. L'événement `import` (un seul par import confirmé, avec son bilan `summary`,
écrit par la confirmation de `POST /collection/imports/:importId/confirm`) est dans le même flux, sans
carte, finition ni variation. Les événements sont dans deux tables du schéma `history` :
`movement_events` (acquisition, retrait, correction) et `import_events`, qui partagent une même
séquence d'identifiants (`history.event_id_seq`) : un `id` n'appartient qu'à un événement et l'ordre
(date, puis `id`) reste total. `type=import` ne lit que les imports ; un autre `type` ne lit que les
mouvements.
Contrat : `docs/api/history.md` du dépôt `pokeledger-frontend`, adopté tel quel par Core.

## Classeurs

Les classeurs regroupent des possessions sans modifier leurs quantités.
L'inventaire est le classeur virtuel par défaut et n'a pas de `binderId`.

| Méthode et route | Corps ou paramètres | Réponse |
| --- | --- | --- |
| `GET /binders` | `name` et `cardId` facultatifs ; en-tête `X-PokeLedger-Binders-Version: 2` facultatif | `200` : classeurs du compte. Avec `cardId` (format v2) : **tous** les classeurs du compte, triés par nom ; `possessionIds` ne liste que les possessions de cette carte (`[]` si le classeur ne la contient pas) |
| `POST /binders` | `name` requis, `complete` et `color` facultatifs | `201` : classeur créé (détail v2 avec l’en-tête) |
| `GET /binders/:binderId` | — | `200` : classeur |
| `PUT /binders/:binderId` | Au moins un de `name`, `complete`, `color` ; `expectedRevision` facultatif | `200` : classeur modifié (détail v2 avec l’en-tête) ; `409 REVISION_CONFLICT` |
| `DELETE /binders/:binderId` | — | `200` : `{ "deleted": true }` ; les possessions restent |
| `GET /binders/:binderId/items` | — | `200` : liens et possessions dans l'ordre manuel |
| `POST /binders/:binderId/items` | `{ "itemId": 12 }`, `expectedRevision` facultatif | `201` : lien, ajouté à la fin sans doublon (détail v2 avec l’en-tête) ; `409 CARD_ALREADY_IN_BINDER`. `expectedRevision` est accepté mais non comparé (P2A26E1-216) |
| `PUT /binders/:binderId/items/:itemId` | `{ "position": 0 }` | `200` : lien déplacé |
| `DELETE /binders/:binderId/items/:itemId` | `?expectedRevision=` facultatif | `200` : `{ "deleted": true }` (détail v2 avec l’en-tête) ; `409 REVISION_CONFLICT` |

Le nom accepte de 1 à 100 caractères après retrait des espaces aux extrémités,
avec le même calcul de longueur qu’Android. La création exige un nom et la
modification peut l’omettre. Les valeurs manquantes ou vides pour un nom requis
renvoient `400 VALIDATION_FAILED` avec `errors: [{ field: "name", code: "REQUIRED" }]`.
Un nom de plus de 100 caractères renvoie `TOO_LONG` pour le champ `name`.
Un changement de nom, de statut `complete` ou de couleur augmente la révision de
1 par mise à jour. Réappliquer les mêmes valeurs conserve la révision.

**Écritures v2 (P2A26E1-187).** Avec `X-PokeLedger-Binders-Version: 2`, `POST` et `PUT /binders`,
`POST` et `DELETE /binders/:binderId/items` répondent par le détail du classeur (ordre `custom`,
nouvelle révision). Pour `PUT` et `DELETE`, `expectedRevision` (corps, ou `?expectedRevision=` pour `DELETE`) est comparé
et la révision mise à jour dans la même transaction : une révision périmée renvoie
`409 REVISION_CONFLICT` sans modification ; absente, l’écriture reste historique (sans comparaison).
L’ajout (`POST /binders/:binderId/items`) fait exception depuis P2A26E1-216 : `expectedRevision` y est validé mais non comparé,
et les ajouts simultanés passent l’un après l’autre.
La création n’a pas de révision précédente. Matrice complète : [docs/api-inventaire.md](docs/api-inventaire.md#écritures-v2-et-contrôle-de-révision-p2a26e1-187).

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

## Profil du compte connecté (P2A26E1-11)

Contrat détaillé, règles et erreurs : [docs/api-profils.md](docs/api-profils.md). Le profil est créé privé
au premier accès, avec le pseudo Auth comme nom affiché.

| Méthode et route | Corps ou paramètres | Réponse |
| --- | --- | --- |
| `GET /profiles/me` | — | `200` : profil du compte (`id`, `username`, `displayName`, `visibility`, `contactMessage`, `avatarUrl`, `revision`) |
| `PATCH /profiles/me` | `expectedRevision` et au moins un de `displayName`, `visibility`, `contactMessage` | `200` : profil, `revision` + 1 ; `409 REVISION_CONFLICT` |
| `PUT /profiles/me/avatar` | multipart : `photo` (JPEG) et `expectedRevision` | `200` : profil avec la nouvelle `avatarUrl` |
| `DELETE /profiles/me/avatar?expectedRevision=` | — | `200` : profil, `avatarUrl` à `null` |
| `GET /profiles/avatars/:avatarId` | — | `200` : le JPEG (`Cache-Control: private, no-store`) |
| `GET /profiles/me/preferences` | — | `200` : `theme`, `darkMode`, `language` (défauts `eevee`, `system`, `system` si rien n'est enregistré) |
| `PATCH /profiles/me/preferences` | `theme`, `darkMode`, `language`, tous facultatifs (modification partielle) | `200` : les trois champs ; `400 VALIDATION_FAILED` (`UNKNOWN_FIELD`, `INVALID_VALUE`) |

## Amis et profils publics (P2A26E1-59)

Le côté « amis » de `friend-requests` / `friends` et la lecture des profils des autres comptes,
tels que l'application Android les appelle (`TradesApi`, `SocialApi`, `ProfileApi`). Tout exige une
session. Le profil d'un compte est créé dès sa première requête authentifiée, sur toute route protégée (P2A26E1-177), donc un compte inscrit est trouvé par pseudo même sans avoir ouvert Échanges.

| Méthode et route | Corps ou paramètres | Réponse |
| --- | --- | --- |
| `GET /profiles/:profileId` | — | `200` : `PublicProfile` ; `404 PROFILE_NOT_FOUND` si inconnu, mal formé ou privé et non ami (le sien est toujours lisible) |
| `GET /profiles?username=&page=&pageSize=` | sous-chaîne de `username`, sans casse ; `pageSize` ≤ 100 (défaut 20) | `200` : `{ items: [{ profile, canView, relationship }], page, pageSize, total }` |
| `POST /friend-requests` | `{ "recipientId": "…" }` | `201` : `FriendRequest` |
| `GET /friend-requests?direction=incoming\|outgoing` | `page`, `pageSize` | `200` : page de `FriendRequest` en attente, plus récentes d'abord |
| `POST /friend-requests/:id/accept` · `/reject` | — | `200` : `FriendRequest` (`accepted` / `rejected`) |
| `GET /friends` | `page`, `pageSize` | `200` : page de `PublicProfile`, par pseudo (minuscules) puis id |
| `DELETE /friends/:profileId` | — | `200` : `{ "id": "…" }` |

`PublicProfile` : `id`, `username`, `visibility`, `displayName`, `avatarUrl`. `FriendRequest` :
`id`, `sender`, `recipient` (deux `PublicProfile`), `status`. `relationship` : `none`, `friend`,
`incoming` (le compte a reçu une demande en attente) ou `outgoing`. La recherche ne porte que sur
`username`, ne renvoie jamais le compte connecté et classe : pseudo exact d'abord, puis pseudo en
minuscules, puis id ; une recherche vide donne `items: []`. `%` et `_` sont du texte ordinaire.

Erreurs : `POST /friend-requests` : `400 VALIDATION_FAILED` (`recipientId` : `REQUIRED`, `INVALID`,
`SELF`), `404 PROFILE_NOT_FOUND`, `409 FRIEND_REQUEST_ALREADY_EXISTS` (déjà amis, ou demande en
attente dans un sens ou l'autre). `GET /friend-requests` sans `direction` valide : `400 INVALID_QUERY`
(`errors: [{ field: "direction", code: "INVALID" }]`). `accept` / `reject` : `404
FRIEND_REQUEST_NOT_FOUND` (inconnue ou le compte n'est pas le destinataire), `409 INVALID_TRANSITION`
(déjà traitée) ; accepter crée l'amitié dans la même transaction. `DELETE /friends/:profileId` : `404
FRIEND_NOT_FOUND`. Un identifiant qui n'est pas un UUID répond comme un inconnu (`404`). Retirer un ami
fait disparaître aussitôt ses offres privées pour le compte (la visibilité suit l'amitié).
Les [classeurs et photos consultables](docs/api-profils.md#consultation-visiteur-p2a26e1-62)
suivent la même règle d'accès, vérifiée à chaque requête.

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

## Cartes à l'échange (P2A26E1-163, 164, 165)

`trade-offers` du frontend. **Écrire** (créer, changer, retirer) reste réservé au propriétaire : une offre
d'un autre compte donne `404`. **Lire** (liste, détail) montre les offres actives du compte et celles des
profils publics et des amis. Une offre ne modifie jamais le stock. Une seule offre active par possession.

| Méthode et route | Corps ou paramètres | Réponse |
| --- | --- | --- |
| `POST /trade-offers` | `{ "itemId": "12", "quantity": 2 }` (`itemId` texte ou entier) | `201` : `OfferDto` (crée le profil du compte au besoin) |
| `GET /trade-offers` | `page`, `pageSize` (défaut 20, max 100) et filtres facultatifs combinés par ET : `cardId` (identifiant fournisseur exact), `setId` (sans casse), `name` (sous-chaîne sans casse, 100 car. max), `rarity` (sans casse), `finish` (`normal`, `holo`, `reverse`), `nationalPokedexNumber` (entier ≥ 1, jamais un numéro de collection), `ownerId` (UUID d'un profil), `matchesMyWishlist` (`true` filtre, `false` ne filtre pas) | `200` : `{ items, page, pageSize, total }` |
| `GET /trade-offers/:id` | — | `200` : `OfferDto` (y compris `withdrawn` ou `unavailable` pour un participant d'une proposition qui la vise) ; sinon `404 OFFER_NOT_FOUND` |
| `PATCH /trade-offers/:id` | `{ "quantity": 3, "expectedRevision": 1 }` | `200` : `OfferDto` (`revision` + 1) |
| `DELETE /trade-offers/:id?expectedRevision=2` | — | `200` : `{ "id": "…" }` (offre retirée) |

`GET /trade-offers` : offres `active` visibles du compte, de la plus récente à la plus ancienne (puis par
identifiant croissant). « Mes offres » de l'application est `ownerId` = son propre identifiant. Visibilité : ses
offres, celles d'un profil `public`, celles d'un ami (profil `private`) ; un retrait d'amitié les cache aussitôt.
`matchesMyWishlist=true` : offres dont la carte (toute finition) est cible d'un objectif du compte, quel que soit
le type d'objectif et que la carte soit déjà possédée ou non (comme le mock du frontend). Un paramètre inconnu ou
une valeur invalide (dont un `ownerId` qui n'est pas un UUID) donne `400 VALIDATION_FAILED`.

`OfferDto` : `id`, `owner` (`PublicProfile` : `id`, `username`, `visibility`, `displayName`, `avatarUrl`),
`offeredCard { card, finish }`, `quantity`, `status` (`active`, `withdrawn` ou `unavailable`), `revision`. L'offre
est expurgée : jamais la possession, le stock total, les doubles ni la photo. `unavailable` (stock tombé sous la
quantité offerte) n'est montré qu'au propriétaire, qui doit la corriger ; les autres comptes ne voient plus l'offre
(liste et détail : `404`). Une ancienne offre sans profil propriétaire (créée avant les profils) n'est vue que de son
propriétaire, avec un `owner` minimal tiré de la session (pseudo Auth, `visibility` `private`, sans avatar).
Exception du détail (P2A26E1-176) : `GET /trade-offers/:id` renvoie l'offre, quel que soit son statut (`withdrawn`
et `unavailable` inclus), au demandeur et au propriétaire d'une proposition qui la vise (toute proposition, quel que
soit son statut, acceptée comprise), même si l'offre n'est plus visible du compte. Elle reste expurgée comme ci-dessus.
Tout autre compte garde la règle de visibilité (`404`), et la liste `GET /trade-offers` ne change pas.
Erreurs : `400 VALIDATION_FAILED` (dont `LOCAL_CARD_NOT_ALLOWED` : carte personnelle refusée), `404 ITEM_NOT_FOUND`
(possession d'un autre compte ou absente), `404 OFFER_NOT_FOUND` (offre inconnue, retirée ou non visible sans proposition en commun, ou d'un autre
compte pour `PATCH` et `DELETE`), `409 OFFER_UNAVAILABLE` (quantité > stock, offre déjà active, offre retirée),
`409 REVISION_CONFLICT`.

## Propositions d'échange

Contrat lu par l'application : `docs/api/trades-contract.md` et `TradesApi.kt` du dépôt
`pokeledger-frontend` (`ProposalDto`, `ProposalPageDto`, `ContactDto`). Seuls le demandeur et le
propriétaire de l'offre voient une proposition ; pour tout autre compte elle n'existe pas (`404`).
**Aucune route ne modifie un stock** : un échange ne change jamais les quantités.

| Méthode et route | Corps ou paramètres | Réponse |
| --- | --- | --- |
| `POST /trade-proposals` | `{ "offerId", "quantity", "offeredItems": [{ "itemId", "quantity" }] }` (`offeredItems` facultatif) | `201` : `ProposalDto` |
| `GET /trade-proposals` | `direction=incoming\|outgoing` (obligatoire), `status` (`pending`, `accepted`, `rejected`, `cancelled`, `completed`), `page`, `pageSize` | `200` : `{ items, page, pageSize, total }`, plus récentes d'abord |
| `GET /trade-proposals/:id` | — | `200` : `ProposalDto` |
| `POST /trade-proposals/:id/accept` | `{ "expectedRevision": 1 }` | `200` : `ProposalDto` (`revision` + 1) |
| `POST /trade-proposals/:id/reject` | `{ "expectedRevision": 1 }` | `200` : `ProposalDto` |
| `POST /trade-proposals/:id/cancel` | `{ "expectedRevision": 1 }` | `200` : `ProposalDto` |
| `POST /trade-proposals/:id/complete` | `{ "expectedRevision": 2 }` | `200` : `ProposalDto` (`completed`, `revision` + 1) ; contrat dans [docs/api-echanges.md](docs/api-echanges.md) |
| `GET /trade-proposals/:id/contact` | — | `200` : `{ participants: [{ profileId, username, contactMessage }] }` (demandeur puis propriétaire) |

`ProposalDto` : `id`, `offerId`, `requester` et `owner` (`PublicProfile`), `quantity`, `status`
(`pending`, `accepted`, `rejected`, `cancelled`, `completed`), `revision`, `offeredCards` `[{ card, finish, quantity }]`.
Les cartes proposées sont un instantané : jamais l'identifiant de la possession, la photo, le stock
total ni les classeurs. Elles sont rendues par carte puis finition.

Règles de création (ordre du mock) : corps (`400 VALIDATION_FAILED`, champs `quantity`,
`offerId`, `offeredItems` avec `REQUIRED`, `NOT_INTEGER`, `NOT_POSITIVE`, `TOO_LARGE`, `INVALID` ;
`offeredItems` refuse aussi un `itemId` en double) ; cartes proposées = possessions du demandeur,
du catalogue, quantité ≤ stock, sinon `409 OFFER_UNAVAILABLE` ; offre visible du demandeur, sinon
`404 OFFER_NOT_FOUND` ; sa propre offre : `400 VALIDATION_FAILED` avec `offerId: OWN_OFFER` ; offre
active, quantité ≤ offerte et ≤ stock relu du propriétaire, sinon `409 OFFER_UNAVAILABLE`.

Transitions : accepter ou refuser = propriétaire, proposition en attente ; annuler = demandeur
si en attente, ou l'un ou l'autre une fois acceptée ; terminer (`complete`, P2A26E1-198, règle proposée à valider) = l'un ou l'autre
des participants, proposition acceptée seulement, `completed` est final ; sinon `409 INVALID_TRANSITION`. Contrôles
dans l'ordre : participant (`404 PROPOSAL_NOT_FOUND`), `409 REVISION_CONFLICT`, transition permise,
puis, à l'acceptation, offre et stocks relus (offre active, propriétaire, demandeur : identité,
carte, finition, quantité) sinon `409 OFFER_UNAVAILABLE`. Chaque transition ajoute 1 à `revision`
(transaction sérialisable, rejouée en cas de course). Contact : proposition acceptée seulement,
sinon `403 CONTACT_NOT_AVAILABLE` ; il vient des profils de Core (jamais de courriel ni de
`auth.users`). `status=completed` renvoie les propositions terminées (N3.10). Aucune transition, `complete`
comprise, ne modifie un stock. `direction` ou `status` invalide : `400`.

## Statistiques de la collection

Contrat lu par l'application : `docs/api/collection-tools-contract.md` du dépôt
`pokeledger-frontend` (`CollectionStatistics`).

| Méthode et route | Paramètres | Réponse |
| --- | --- | --- |
| `GET /collection/statistics` | `setId`, `rarity`, `finish` facultatifs, combinés | `200` : `{ copies, distinctCards, references, duplicates, byRarity, sets }` sur tout l'ensemble filtré, sans pagination |

- `copies` : somme des quantités. `distinctCards` : nombre de cartes différentes, toutes
  finitions confondues. `references` : nombre de couples carte et finition. `duplicates` :
  somme de `max(quantité − 1, 0)` par carte ET finition (RM-STA-01, RM-STA-02).
- `byRarity` : `[{ rarity, copies, distinctCards }]`, trié par nom de rareté (ordre alphabétique,
  `rarity: null` à la fin).
- `sets` : `[{ setId, setName, base, secret }]`, trié par nom, avec les extensions dont
  l'utilisateur possède au moins une carte (après filtres). `base` et `secret` valent
  `{ completed, total, acquired, target, missing }` : `completed` compte les cartes
  **distinctes** possédées (un exemplaire suffit, toutes finitions) sur `total`, les cartes
  actives du catalogue officiel de l'extension (RM-STA-03). Les secrètes sont à part et
  `secret` vaut `null` quand l'extension n'en a aucune. Un secret inconnu (`is_secret` nul)
  compte comme non secret. Les cartes locales n'entrent dans aucune extension officielle et une
  carte retirée du catalogue ne compte pas.
- Les filtres s'appliquent aux possessions : `setId=personal` ne garde que les cartes
  personnelles (sans extension, donc `sets` est vide), `rarity` ne tient pas compte de la casse,
  `finish` vaut `normal`, `holo` ou `reverse`. Le total d'une extension reste celui de tout son
  catalogue, quel que soit le filtre (règle provisoire du frontend, à valider).
- Une collection vide donne des zéros et des listes vides, jamais une division par zéro
  (RM-STA-04) ; les possessions des autres comptes ne comptent jamais. Les agrégats sont calculés
  par PostgreSQL (RM-STA-05) et relus à chaque appel.
- Une valeur vide, répétée ou invalide, et un paramètre inconnu, donnent `400 VALIDATION_FAILED`.

## Estimation de la collection

Contrat lu par l'application : `docs/api/valuation-contract.md` du dépôt `pokeledger-frontend`
(`CollectionValuationDto`). Ticket P2A26E1-49 (sous-tâche P2A26E1-50).

| Méthode et route | Paramètres | Réponse |
| --- | --- | --- |
| `GET /collection/valuation` | aucun | `200` : `{ currency, estimatedAt, total, items }` sur toute la collection, sans pagination |

- `currency` vaut toujours `USD` : les prix viennent de TCGplayer via Cardex (catalog-sync les
  garde dans `catalog.card_prices`, Core les lit ; Core n'appelle jamais Cardex). `estimatedAt` est
  l'instant de la requête.
- `items` : une ligne par possession (carte et finition), `{ id, cardId, name, setName?, number?,
  finish, quantity, price? | missingReason? }`. `id` est l'identifiant de la possession en texte,
  `cardId` celui de l'inventaire. Triées par nom, identifiant de carte puis finition.
- `price` : `{ amount, source, referencedAt, referencedAtIsReadDate }`. `amount` est une chaîne décimale à deux décimales
  (le prix « market » de **la finition possédée**, jamais celui d'une autre finition), `source`
  vaut `TCGplayer`, `referencedAt` est la date du prix chez Cardex (UTC). Si Cardex ne date pas
  le prix, `referencedAt` est la date où catalog-sync l'a lu et `referencedAtIsReadDate` vaut `true`
  (`false` sinon) : l'application doit le dire.
- Un prix inconnu n'est jamais zéro : la ligne porte `missingReason: "unknown"` (carte sans prix
  pour cette finition, carte personnelle, extension tcgdex, date de prix illisible). Un prix connu
  de zéro est valide. Un prix daté après `estimatedAt` ou dans une autre devise est donné comme
  inconnu. `source_unavailable` n'est pas utilisé : Core lit sa base, pas une source externe.
- `total` : somme exacte (décimale, jamais des flottants) de prix × quantité des seules lignes
  avec prix ; `null` si aucune ligne n'a de prix, y compris collection vide (réponse `200`).
- Lecture seule ; l'utilisateur vient de la session ; réponse `Cache-Control: private, no-store`.
  Une panne de base donne une erreur serveur, jamais une collection vide.

## Session du portail d’administration (P2A26E1-206)

`GET /admin/session` exige un bearer opaque valide et le rôle `admin`.
Réponse 200 `{ "userId": "<uuid>", "role": "admin" }`, `Cache-Control: no-store`.
Session absente/expirée/supprimée : 401 ; rôle autre que admin : 403.
Même garde SQL en lecture seule que `/admin/catalog/sync`, vérifiée à chaque appel.
Ne crée ni ne renouvelle de session, ne lit pas `auth.users`, ne renvoie jamais le token.
Le portail utilise cette route pour protéger ses pages, Swagger et les JSON OpenAPI.
