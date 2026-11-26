# PokeLedger Core API

API métier de PokeLedger, une application Android de gestion de collections de
cartes Pokémon. Ce dépôt contient le socle NestJS de l'API Core ; le service
d'authentification et les workers sont des services distincts.

> **État du projet : en développement.** Le catalogue, l'inventaire, les classeurs,
> les sessions et l'intégration avec le worker `catalog-sync` sont implémentés.
> L'historique de la collection est lisible (`GET /history/events`, lecture seule) : un seul flux pour
> les acquisitions, retraits, corrections et imports confirmés. Les objectifs (et la wishlist), les
> statistiques et l'import CSV avec aperçu sont aussi implémentés. Le marketplace d'échange est implémenté :
> profil du compte, amis, offres d'échange visibles selon la visibilité du profil et propositions d'échange
> avec contact après acceptation (aucun stock n'est modifié par un échange).

## Architecture cible

L'application Android communique séparément avec Auth pour les comptes et les
jetons, et avec Core pour les fonctionnalités métier. Les services partagent
une base PostgreSQL, organisée par schémas, tandis que Core et le worker
`catalog-sync` utilisent Redis et BullMQ pour la synchronisation du catalogue.

| Composant | Responsabilité prévue |
| --- | --- |
| Auth | Comptes, connexion, renouvellement des jetons et schéma `auth` |
| Core API | Catalogue, collection, objectifs, historique, import/export, profils, amis et échanges |
| Worker `catalog-sync` | Seul service à parler à Cardex : synchronisation du catalogue en anglais et vérifications unitaires |

Le worker `catalog-sync` n'est pas exposé publiquement en HTTP. Les travaux
asynchrones (synchronisation) seront suivis par interrogation de leur statut (*polling*).
Core ne parle jamais à Cardex : il lit le catalogue dans la base locale.
Redis n'est pas utilisé par Auth.

Core ne modifie jamais le schéma `auth` et lit seulement `auth.sessions`. Les routes métier
utilisent l'identifiant de la session, sans clé étrangère SQL vers `auth.users`.
En production, le jeton est vérifié dans `auth.sessions` à partir de son hash.
Contrat : docs/03 §6 du repo d'infra.

Voir [l'architecture backend](docs/PokeLedger-Architecture-Backend.pdf) pour
la description complète. Le [dossier de démarrage](docs/02%20-%20Dossier%20de%20d%C3%A9marrage%281%29.docx)
présente les livrables et contraintes du projet de cours.

## Base de données

La cible est une base PostgreSQL partagée avec les schémas `auth`, `catalog`,
`collection`, `goals` et `history`. Core gère les migrations de `collection`, `goals` et
`history` (rôle `core_svc`), catalog-sync celles de `catalog`, Auth celles de `auth`.

Le schéma Prisma de ce dépôt décrit les cartes du catalogue, les modèles `Item`, `Binder`, `BinderCard` et
`InventoryImport` du schéma `collection`, les modèles du marketplace (`Profile`, `FriendRequest`, `Friendship`,
`TradeOffer`, `TradeProposal`, `TradeProposalCard`, aussi dans `collection`), `ImportEvent` et `MovementEvent` du schéma `history`, et les modèles
`Objective` et `ObjectiveCard` du schéma `goals` (aucune progression stockée). `collection.items` porte
la quantité (une ligne par utilisateur, carte et finition) ; `binder_cards` n'est
qu'un lien vers une possession avec sa position. L'inventaire est le classeur par
défaut, virtuel : il n'a aucune ligne dans `Binder`. Le marketplace ne modifie jamais `collection.items` :
une offre, une proposition ou son acceptation ne déplacent aucun stock. Un profil a l'identifiant du compte Auth
(pas de clé étrangère SQL vers `auth.users`) ; il est privé par défaut. L'historique vit dans le
schéma `history` : `history.movement_events` garde un événement par acquisition, retrait ou
correction validé, écrit dans la même transaction que la mutation ; `history.import_events` garde
un événement par import confirmé. Les deux prennent leur `id` dans la même séquence
(`history.event_id_seq`), pour qu'un identifiant ne soit jamais partagé et que l'ordre reste total.
Les autres champs
indicatifs issus d'un exemple JSON restent ignorés par le client. Les migrations
se lancent avec `npm run migrate:deploy` (ou l'image Docker cible `migrate`), avec la
connexion `core_svc`, **après** les migrations du catalogue (repo catalog-sync). Ne lancez
pas de `db push` ni d'introspection sur une base partagée.

### Droit de lecture de catalog-sync sur les cartes possédées

catalog-sync doit savoir quelles cartes sont possédées pour rafraîchir leurs prix, mais il n'a aucun droit
sur le schéma `collection`. La migration `20261126090000_owned_cards_view` crée la vue
`collection.owned_cards` (une seule colonne `card_id`, texte, valeurs distinctes) et donne à
`catalog_sync_svc` `USAGE` sur le schéma `collection` et `SELECT` sur cette vue, rien d'autre : ni
`collection.items`, ni une autre table. Les cartes locales (`catalog.cards.owner_id` non nul) sont
exclues ; la vue n'expose ni compte, ni quantité, ni finition, ni date. Elle s'exécute avec les droits de
`core_svc` (son propriétaire). Si `catalog_sync_svc` n'existe pas, la migration crée la vue et saute les
droits. N'ajoutez pas `FORCE ROW LEVEL SECURITY` sur `collection.items` ou `catalog.cards` sans policy pour
`core_svc` : la vue serait vide. Sans cette vue, catalog-sync continue mais ne rafraîchit pas les prix :
déployez Core (migration) avant ou en même temps que catalog-sync.

## Démarrage local

### Prérequis

- Node.js compatible avec les dépendances verrouillées : `^20.19`, `^22.12`
  ou `>=24`, ainsi que npm.
- Une base PostgreSQL accessible et provisionnée séparément. Redis n'est pas
  nécessaire pour le squelette actuel.

### Installation

```sh
npm ci
cp .env.example .env
```

Modifiez `.env` avec les paramètres de votre base :

| Variable | Description |
| --- | --- |
| `DATABASE_URL` | URL PostgreSQL, par exemple `postgresql://utilisateur:mot-de-passe@localhost:5432/pokeledger` |
| `PORT` | Port HTTP ; `3000` par défaut |
| `CATALOG_VERIFY_MAX_PER_MINUTE` | Nombre maximal de vérifications Cardex envoyées à catalog-sync par minute et par compte ; `30` par défaut. Une valeur absente, non entière ou ≤ 0 est ignorée (le défaut s'applique et un avertissement est journalisé). Au-delà : `429` avec `Retry-After`, sans appeler catalog-sync. Le compteur est dans Redis (partagé entre instances) si `REDIS_URL` est défini, sinon en mémoire |

Le port PostgreSQL est configuré dans `DATABASE_URL`. Les routes du catalogue
supposent que les migrations de catalog-sync ont créé la table `catalog.cards`.

Adaptez ou remplacez l'URL si votre `.env` existant pointe encore vers SQLite.
N'utilisez pas d'identifiants de production en développement et ne commitez
pas de secrets.

```sh
npm run prisma:generate
npm run start:dev
```

L'API écoute par défaut sur le port `3000`. Prisma établit la connexion à
PostgreSQL à la première requête, pas au démarrage : une API démarrée ne
garantit donc pas que la base est accessible.

## Docker

L'image par défaut ne démarre que l'API : PostgreSQL doit déjà être accessible et aucune
migration n'est appliquée au démarrage. Pour migrer, construire la cible `migrate`
(`docker build --target migrate .`) et la lancer avec `DATABASE_URL` en `core_svc`, une
fois, avant l'API. Elle crée d'abord le journal des migrations dans le schéma `collection`
(`prisma/init-migration-journal.sql`) : sans lui, Prisma refuse de migrer (erreur P3005) car
le schéma `catalog` contient déjà des tables d'un autre historique. Elle est sans effet si
tout est déjà appliqué.

### Développement

Si ce n'est pas déjà fait, créez le fichier d'environnement :

```sh
cp .env.example .env
```

Dans `.env`, configurez `DATABASE_URL` avec l'adresse accessible
depuis le conteneur et, au besoin, `PORT`. `localhost` désigne le conteneur
lui-même : pour une base publiée sur la machine hôte, utilisez
`host.docker.internal` et le port publié. La base doit accepter les connexions
depuis le réseau Docker. Si elle n'est accessible que sur un réseau Docker
privé, reliez l'API à ce réseau et utilisez le nom DNS de la base.
Cette adresse peut différer de celle utilisée lorsque l'API tourne directement
sur l'hôte. Ne commitez pas ce fichier, qui peut contenir des identifiants.

```sh
docker compose up -d --build
```

Les modifications dans `src/` sont rechargées automatiquement. Après une
modification du schéma Prisma, régénérez le client dans le conteneur avec
`docker compose exec core-api npm run prisma:generate`.
Après une modification des dépendances ou de la configuration de compilation,
reconstruisez l'image avec la commande `up --build` ci-dessus.
Pour consulter les logs : `docker compose logs -f`.
Pour arrêter les conteneurs : `docker compose down`.

### Image de déploiement

```sh
docker build -t pokeledger-core-api .
docker run --rm --env-file .env \
  --add-host host.docker.internal:host-gateway \
  -p 3000:3000 pokeledger-core-api
```

L'exemple publie le port `3000` ; adaptez le mappage si `PORT` est différent.
En déploiement, fournissez les variables et secrets par le mécanisme de votre
environnement, sans les intégrer à l'image. Comme pour le démarrage local,
`GET /health/live` ne vérifie pas la connexion à PostgreSQL.

Prisma 7 utilise ici l'adaptateur PostgreSQL et le compilateur de requêtes
WebAssembly inclus dans `@prisma/client` ; aucun moteur natif ne doit être
copié dans l'image. Pour vérifier le client compilé dans l'image de production
avec une base PostgreSQL temporaire et isolée :

```sh
sh test/docker-prisma-smoke.sh
```

Cette vérification nécessite Docker et Node.js. Elle ne modifie aucune base
existante.

## Routes disponibles

| Méthode et route | Réponse | Portée |
| --- | --- | --- |
| `GET /` | `Hello World!` | Public |
| `GET /health/live` | `{"status":"ok"}` ; vérifie le processus, pas PostgreSQL | Public |
| `GET /catalog/cards` | Liste paginée de cartes | Session |
| `GET /catalog/cards/match` | Correspondance des textes d'un scan, paginée | Session |
| `GET /catalog/cards/:id` | Détail d'une carte | Session |
| `GET /catalogue/cards`, `/catalogue/cards/match`, `/catalogue/cards/:id` | Alias des trois routes de catalogue ci-dessus | Session |
| `POST /collection/items` | Ajoute une carte à l'inventaire (`cardId`, `finish`, `quantity`, `scanned` facultatif) ; la quantité s'additionne si la carte et la finition existent déjà | Session |
| `POST /collection/items/local` | Crée ou réutilise une carte locale et l'ajoute à l'inventaire (`name`, `number`, `setId`, `finish`, `quantity`) | Session |
| `GET /sets` | Liste non paginée des extensions (`id`, `name`, `printedTotal`, `total`, `releaseDate`, `supported`) ; filtre `name`, tri `sort` | Session |
| `GET /pokemon` | Espèces Pokémon du catalogue (`nationalPokedexNumber`, `name`), filtres `name` et `nationalPokedexNumber`, non paginée ; détail dans [routes.md](routes.md) | Session |
| `GET /collection/items` | Liste paginée de l'inventaire avec les doubles (`quantity - 1`, par carte et finition) | Session |
| `GET /collection/sets` | Inventaire par extension : une ligne par extension, paginée, avec ses premières cartes | Session |
| `GET /collection/summary` | Totaux de la collection filtrée : exemplaires, cartes différentes, doubles | Session |
| `PATCH /collection/items/:id` | Modifie la quantité ou la finition ; une finition déjà présente est fusionnée sans perte | Session |
| `PUT /collection/items/:id/photo` | Remplace la photo personnelle (`multipart/form-data`, partie `image`, JPEG/PNG/WebP) ; rend la possession complète | Session |
| `PUT /collection/items/:id` | Ancienne route de photo (champ `photo`), dépréciée ; rend `{ "updated": true }` | Session |
| `GET /collection/items/:id/photo` | Récupère la photo personnelle | Session |
| `DELETE /collection/items/:id/photo` | Supprime la photo personnelle ; rend la possession complète | Session |
| `DELETE /collection/items/:id` | Retire la possession et ses liens aux classeurs | Session |
| `GET /history/events` | Historique de la collection par curseur (`limit`, `cursor`, `type`, `order`) : `{ items, nextCursor }` ; lecture seule | Session |
| `GET /binders?name=...&cardId=...` | Liste les classeurs de l'utilisateur ; avec `cardId`, tous les classeurs et, dans chacun, les possessions de cette carte | Session |
| `POST /binders` | Crée un classeur (`name`, `complete`) | Session |
| `GET /binders/:binderId` | Détail d'un classeur | Session |
| `PUT /binders/:binderId` | Modifie un classeur | Session |
| `DELETE /binders/:binderId` | Supprime le classeur et ses liens, jamais les possessions | Session |
| `GET /binders/:binderId/items` | Possessions du classeur, dans l'ordre manuel | Session |
| `POST /binders/:binderId/items` | Lie une possession (`itemId`) à la fin du classeur, sans doublon | Session |
| `PUT /binders/:binderId/items/:itemId` | Change la position (`position`) | Session |
| `DELETE /binders/:binderId/items/:itemId` | Retire le lien, sans toucher à la quantité | Session |
| `POST /trade-offers` | Déclare une offre d'échange sur une de ses possessions (`itemId`, `quantity` ≤ stock) ; une offre active par possession | Session |
| `GET /trade-offers` | Offres actives visibles du compte (siennes, profils publics, amis), filtres `cardId`, `setId`, `name`, `rarity`, `finish`, `nationalPokedexNumber`, `ownerId`, `matchesMyWishlist`, paginées | Session |
| `GET /trade-offers/:id` | Détail d'une offre active visible du compte ; relue aussi, même retirée ou indisponible, par le demandeur et le propriétaire d'une proposition qui la vise (sinon `404`) | Session |
| `PATCH /trade-offers/:id` | Change la quantité (`quantity`, `expectedRevision`) | Session |
| `DELETE /trade-offers/:id?expectedRevision=` | Retire l'offre ; le stock n'est jamais modifié | Session |
| `POST /trade-proposals` | Propose d'acheter des copies d'une offre visible, avec ou sans cartes en retour (`offerId`, `quantity`, `offeredItems`) ; aucun stock modifié | Session |
| `GET /trade-proposals`, `GET /trade-proposals/:id` | Propositions reçues ou envoyées (`direction`, `status`, pagination), détail ; participants seulement | Session |
| `POST /trade-proposals/:id/accept`, `/reject`, `/cancel`, `/complete` | Fait avancer la proposition (`expectedRevision`) ; l'acceptation relit l'offre et les stocks ; détail dans [routes.md](routes.md#propositions-déchange) | Session |
| `GET /trade-proposals/:id/contact` | Contact des deux participants (pseudo, message), seulement une fois acceptée | Session |
| `GET /collection/valuation` | Estimation de la collection : une ligne par possession avec le prix de sa finition (USD, TCGplayer) ou `missingReason`, et le total exact ; détail dans [routes.md](routes.md#estimation-de-la-collection) | Session |
| `GET /collection/statistics` | Statistiques de la collection (exemplaires, cartes distinctes, doubles, raretés, progression par extension), filtres `setId`, `rarity`, `finish` ; détail dans [routes.md](routes.md#statistiques-de-la-collection) | Session |
| `GET /goals`, `GET /goals/missing`, `GET /goals/:id` | Objectifs et wishlist (type `wishlist`) avec leur progression, cartes manquantes, détail (`sort=number`) | Session |
| `POST /goals`, `PATCH /goals/:id`, `DELETE /goals/:id` | Crée, remplace le nom et les cartes, supprime un objectif ; détail dans [routes.md](routes.md#objectifs-et-wishlist) | Session |
| `GET /profiles/me`, `PATCH /profiles/me` | Profil du compte connecté (créé privé au premier accès) ; modification avec `expectedRevision` ; détail dans [docs/api-profils.md](docs/api-profils.md) | Session |
| `PUT /profiles/me/avatar`, `DELETE /profiles/me/avatar`, `GET /profiles/avatars/:avatarId` | Avatar du profil (JPEG, 5 Mio au plus) ; lecture par tout compte connecté qui connaît l'URL versionnée | Session |
| `GET /profiles/:profileId` | Profil public d'un compte (`404 PROFILE_NOT_FOUND` si inconnu ou privé et non ami) | Session |
| `GET /profiles?username=` | Recherche de comptes par sous-chaîne de pseudo : `{ profile, canView, relationship }` ; détail dans [routes.md](routes.md#amis-et-profils-publics-p2a26e1-59) | Session |
| `POST /friend-requests`, `GET /friend-requests?direction=` | Envoie une demande d'ami (`recipientId`) ; liste les demandes en attente reçues ou envoyées | Session |
| `POST /friend-requests/:id/accept`, `POST /friend-requests/:id/reject` | Le destinataire répond ; accepter crée l'amitié | Session |
| `GET /friends`, `DELETE /friends/:profileId` | Liste paginée des amis ; retire un ami | Session |
| `POST /catalog/verify` | Vérifie une carte ou une extension auprès de catalog-sync | Session en base |
| `POST /admin/catalog/sync` | Lance une synchronisation | Session en base, rôle `admin` |
| `GET /admin/catalog/sync/:id` | Consulte la synchronisation identifiée par `runId` | Session en base, rôle `admin` |

Recherche précise vérifiée auprès de Cardex : quand `GET /catalog/cards`, à la
page 1, ne trouve aucune carte et que `setId`, `name` et `number` sont tous
fournis (non vides), Core demande à `catalog-sync` de vérifier la carte chez
Cardex (3 s au plus), puis refait la même recherche une seule fois. `absent`
rend la page vide `200` comme avant ; une panne, un quota ou un délai rend
`503` (jamais une page vide). Aucune vérification pour une autre page, une
recherche avec résultat, le scan (`collectorNumber`, `pokedexNumber`) ni
`GET /catalog/cards/match`. Le format de réponse ne change pas.

Limite de fréquence (P2A26E1-210) : chaque compte peut déclencher au plus 30
vérifications Cardex par minute (`CATALOG_VERIFY_MAX_PER_MINUTE`), tous chemins
confondus : `POST /collection/items` (carte absente de la base),
`POST /collection/items/local` (nouvelle carte locale) et la recherche précise de
`GET /catalog/cards`. Une carte déjà en base ne compte pas. Au-delà : `429`
(`code` `TOO_MANY_REQUESTS`, en-tête `Retry-After` en secondes), catalog-sync n'est
pas appelé ; jamais une page vide ni un `503`. La limite d'un compte ne touche pas
les autres.

Les routes non publiques exigent `Authorization: Bearer <jeton>`. Sans jeton valide, la réponse
est `401 UNAUTHORIZED`. L'identifiant de l'utilisateur vient toujours de la session
et jamais de l'adresse ni du corps de la requête ; la ressource d'un autre
utilisateur répond `404`. Pour le catalogue, les extensions, l'inventaire et les classeurs,
les sessions sont lues en production dans `auth.sessions` (`PgSessionLookup`) ; hors
production, `MockSessionLookup` accepte `mock-token-user-a` et `mock-token-user-b`.
Les trois routes de vérification et de synchronisation utilisent une garde distincte
qui lit **toujours** `auth.sessions`, même hors production : les jetons fictifs ne
suffisent donc pas sans session correspondante en base. Auth doit avoir appliqué sa
migration et accordé l'accès en lecture.
Par défaut, aucune route `/auth/*` n'est disponible.

Le détail de chaque route, de ses paramètres et des statuts se trouve dans
[routes.md](routes.md).

Finitions : `normal`, `holo` et `reverse` seulement. Quantité : entier supérieur
ou égal à 1. Une finition dont la colonne `has_normal`, `has_holo` ou
`has_reverse` vaut `false` est refusée (`400`) ; une valeur vide (inconnue)
accepte les trois finitions. Une carte retirée du catalogue (`status = retired`)
répond `409`. La carte locale d'un autre compte répond `404`.

Lors d'un ajout à l'inventaire, une carte absente de la base locale déclenche une vérification auprès de
catalog-sync par Redis (job `verify`, trois secondes au plus) : `absent` donne
`404`, `unavailable` (panne, quota, délai dépassé) donne `503`. La file et les
messages sont ceux du worker de catalog-sync. `REDIS_URL` est obligatoire en
production ; hors production, sans `REDIS_URL`, une doublure répond toujours
`absent` (`StubCatalogVerifier`) et un avertissement est journalisé.

Carte locale (RM-CAT-12) : pour une nouvelle carte, `POST /collection/items/local`
demande à catalog-sync de chercher par `setId`, `name` et `number`. Seul `absent` autorise la
création : `found` répond `409` (ajouter la carte du catalogue), `unavailable`
répond `503`. La carte créée appartient au compte, n'a ni identifiant fournisseur ni
set officiel (`setId` ne sert qu'à la vérification) et ne compte jamais dans la
complétion d'un set. Recréer la même carte (nom et numéro) réutilise la carte
existante du compte sans nouvelle vérification.

Filtres de `GET /collection/items`, tous combinables : `name`, `setId`,
`supertype`, `rarity`, `number` (numéro de collection), `nationalPokedexNumber` (numéro national),
`secret` (`true`/`false`), `cardId`, `finish`, `quantity`, `minQuantity`, `doublesOnly`. Tri : `sort`
(`name`, `set`, `rarity`, `quantity`, `quantity_asc`, sens fixe pour chaque valeur). Le tri par défaut est
`name` ; avec `set`, le numéro de collection se trie par ses premiers chiffres (`25` avant `133`). Les
possessions d'une même carte restent ensemble. Pagination : `page` (1 par défaut) et `pageSize` (20 par défaut,
100 au maximum). Une carte dont `is_secret` est vide n'est pas comptée comme secrète.

Toutes les erreurs ont le même format que les autres services :
`{ "statusCode": 404, "code": "NOT_FOUND", "message": "..." }`. Les codes sont
`VALIDATION_FAILED` (400), `UNAUTHORIZED` (401),
`FORBIDDEN` (403), `NOT_FOUND` (404), `CARD_NOT_FOUND` et `ITEM_NOT_FOUND` (404, lus par Android),
`CONFLICT` (409), `QUANTITY_OVERFLOW` (409), `PAYLOAD_TOO_LARGE` (413),
`SERVICE_UNAVAILABLE` (503) et `INTERNAL_ERROR` (500, sans détail). Le tableau `errors`
est facultatif et apparaît pour certaines erreurs de validation.
Le contrat complet, avec des exemples, est dans
[docs/api-inventaire.md](docs/api-inventaire.md).

Les identifiants de possession (`id` dans `/collection/items`), `binderId` et `itemId`
doivent être des entiers ; l'identifiant d'une carte est une chaîne opaque. Le filtre
`name` de `GET /binders` cherche dans le nom du classeur ; dans l'inventaire il
cherche dans le nom de la carte du catalogue. La recherche de nom est partielle
et insensible à la casse.

Les routes `GET /sets` et du catalogue exigent une session valide.
L'ancien chemin `GET /cards` n'existe plus. La liste de cartes répond `{ "items", "page", "pageSize", "total" }` ;
chaque carte a la forme lue par Android (voir `docs/api-inventaire.md`) ; une carte inconnue donne
`404 CARD_NOT_FOUND`.
Elles donnent accès aux cartes officielles et aux cartes locales appartenant
à l'utilisateur. Les chemins `/catalogue/cards` restent disponibles comme alias.

```sh
curl 'http://localhost:3000/catalog/cards' -H "Authorization: Bearer $TOKEN"
curl 'http://localhost:3000/catalog/cards?page=2&pageSize=50' -H "Authorization: Bearer $TOKEN"
curl 'http://localhost:3000/catalog/cards/swsh3-136' -H "Authorization: Bearer $TOKEN"
```

`GET /sets` lit directement `catalog.sets`, sans dépendre des cartes associées :
une extension sans carte apparaît aussi dans la liste. `total` reprend le total
général de Cardex, qui peut inclure des cartes secrètes. `printedTotal` vaut
`null` sur les extensions et les fiches de carte tant que le catalogue ne dispose
pas d’une source fiable pour le total imprimé hors secrètes. Par exemple, une
extension peut renvoyer `{"id":"example","total":201,"printedTotal":null}`.
`releaseDate` est la date de sortie `AAAA-MM-JJ` (`catalog.sets.release_date`),
`null` si la source n'en donne pas. `?name=` garde les extensions dont le nom contient le texte (sans casse).
`?sort=release_date_desc` (défaut) met les plus récentes d'abord et les dates inconnues à la fin ;
`?sort=name_asc` trie par nom sans casse. À critère égal : nom, puis `id`.
Une valeur invalide ou un paramètre inconnu donne `400 VALIDATION_FAILED`.
Le modèle `CatalogSet` ne stocke pas le statut `supported` de RM-CAT-09. En
l'absence de ce champ et d'une règle de statut exploitable dans les données locales,
la réponse fixe `supported` à `true` pour chaque extension du catalogue. Cette
valeur signifie que l'extension est exposée par le catalogue Core; elle ne prouve
pas à elle seule que toutes ses cartes sont disponibles.

```sh
curl 'http://localhost:3000/sets' -H "Authorization: Bearer $TOKEN"
curl 'http://localhost:3000/sets?name=scarlet&sort=name_asc' -H "Authorization: Bearer $TOKEN"
curl 'http://localhost:3000/catalog/cards?setId=sv3pt5&page=1&pageSize=20' -H "Authorization: Bearer $TOKEN"
```

L'identifiant `id` de chaque extension est la valeur exacte de `CatalogSet.id`
et peut être passé comme `setId` au catalogue de cartes.

La liste utilise `page` (entier à partir de 1, défaut 1) et `pageSize` (entier
de 1 à 100, défaut 20). Les pages au-delà des résultats contiennent `items: []`.

Les critères de carte de `GET /catalog/cards` sont **les mêmes** que ceux de `GET /collection/items`
(code commun : `src/cards/card-criteria.ts`) : `name` (contient, sans casse),
`setId`, `rarity`, `supertype` et `number` (numéro de collection) en
correspondance exacte sans casse, `nationalPokedexNumber` (numéro national, entier ≥ 1) et
`secret` (`true` ou `false` ; une valeur inconnue n'est pas « secrète »).
S'ajoute `type`, propre au catalogue : un élément du tableau `types`, appliqué
en mémoire après les autres filtres en base ; `finish` (`normal`, `holo` ou `reverse`)
garde les cartes dont `availableFinishes` contient cette finition (seul un `false` explicite du
fournisseur la retire, RM-INV-03). Plusieurs filtres sont combinés
avec « et ». `number` est le numéro imprimé de la carte (sans le total), en égalité sans casse :
`4a` trouve `4A` ; il n'ignore pas les zéros initiaux (`004` ne trouve pas `4`). Les `%`, `_` et `\` saisis sont des caractères ordinaires, pas des
jokers. Un paramètre vide (`name=`) ou répété est refusé (`400`), comme les
paramètres inconnus ; les filtres de possession (`minQuantity`, `doublesOnly`) n'existent
que pour l'inventaire. Une valeur invalide de `finish` ou `sort` donne `400`, et `finish` ou
`sort` ne se combinent pas avec `collectorNumber` ou `pokedexNumber`.

**Ordre.** Sans `sort` (ou avec `sort=relevance`, qui n'a pas de classement propre côté Core),
l'ordre est naturel : identifiant d'extension, puis numéro de collection lu comme un nombre
(`sv3pt5-2` avant `sv3pt5-10`), puis texte du numéro (`TG02`, numéros sans chiffres, après),
puis identifiant. Les cartes personnelles (sans extension) viennent en dernier. `sort=name_asc`
trie par nom sans casse, puis identifiant. L'ordre est total : deux pages consécutives ne se
chevauchent pas. Il est calculé en mémoire sur les colonnes d'ordre des cartes qui
correspondent (tout le catalogue visible sans filtre) ; seule la page
demandée est ensuite lue en entier.

Chaque carte de la liste, du détail et de `/match` porte `isSecret` (`true`, `false` ou `null`
si le fournisseur ne le dit pas, RM-CAT-05), comme `CatalogCardDto` du frontend. Les cartes des
vues d'inventaire (`GET /collection/items`) n'ont pas ce champ ; classeurs et objectifs le
portent déjà. Les requêtes filtrées
supposent que les colonnes correspondantes existent dans `catalog.cards`.

### Correspondance après un scan

`GET /catalog/cards/match` accepte le texte reconnu dans les paramètres de requête :

```sh
curl 'http://localhost:3000/catalog/cards/match?name=Eevee&collectorNumber=133%2F165&pokedexNumber=133&page=1&pageSize=10' -H "Authorization: Bearer $TOKEN"
```

Les trois champs sont facultatifs. `name` et `collectorNumber` sont élagués ;
`pokedexNumber` est un entier de 1 à 1500, et `collectorNumber` a le format
`numéro/total`. `collectorNumber` peut être utilisé seul ; sans critère, le
résultat est vide. Un paramètre inconnu ou invalide donne `400`. Pagination : page 1 et 20 cartes par défaut,
100 au maximum ; la réponse utilise le même format que la recherche du catalogue :
`{ "items": [/* cartes du catalogue */], "page": 1, "pageSize": 10, "total": 42 }`.

La recherche lit uniquement le catalogue local et ne crée aucune possession.
Elle propose les cartes actives officielles et locales du compte : les cartes
dont le numéro de collection, le numéro Pokédex ou le nom correspond. Les
correspondances combinant le nom et le numérateur de `collectorNumber`
passent en premier, suivies des correspondances du numérateur seul.
Le nom exact puis la similarité du nom (paires de caractères, sans casse)
déterminent ensuite l'ordre. Les zéros initiaux du
numéro sont ignorés. À similarité égale, une fraction complète correspondante,
puis le numéro Pokédex départagent les cartes. Si le catalogue ne contient que
le numéro sans fraction, celui-ci peut correspondre au numérateur scanné. Le
total de l'extension est une approximation : il ne garantit pas le nombre
imprimé sur la carte. Les égalités restantes sont départagées par identifiant
et les impressions restent distinctes.
Pour compatibilité, `GET /catalog/cards` utilise aussi ce classement si
`collectorNumber` ou `pokedexNumber` est fourni, sans les autres filtres du
catalogue (sauf `name`). Avec `name` seul, il garde sa recherche habituelle.
La photo et son téléversement ne sont pas pris en charge par cette route.
La photo personnelle d'une possession est gérée par `PUT`, `GET` et `DELETE /collection/items/:id/photo` ; voir
[le contrat d'inventaire](docs/api-inventaire.md#photo-dune-possession).

### Synchronisation du catalogue

Core ne parle jamais directement à Cardex. Les routes suivantes publient des
travaux dans Redis pour le worker `catalog-sync` et permettent de suivre le même
`runId` dans `catalog.sync_runs` :

| Méthode et route | Réponse | Portée |
| --- | --- | --- |
| `POST /catalog/verify` | `201` avec `{ "status": "found", "id": "..." }`, `{ "status": "absent" }` ou `{ "status": "unavailable" }` | Session en base |
| `POST /admin/catalog/sync` | `202` avec `{ "runId": "..." }` | Session en base avec rôle `admin`; `mode`: `full` ou `incremental` |
| `GET /admin/catalog/sync/:id` | État, bilan, erreurs et point de reprise du `runId` | Session Bearer avec rôle `admin` |

Le déclenchement automatique lance une synchronisation `incremental` à 03:00 UTC
chaque jour. Il est activé par défaut et peut être désactivé avec
`CATALOG_SYNC_SCHEDULE_ENABLED=false`. Redis et le worker `catalog-sync` doivent
être disponibles pour exécuter les travaux.

Tous les services Core et catalog-sync doivent partager le même `REDIS_URL`.

### Purge des comptes supprimés (P2A26E1-199)

Auth supprime le compte (`DELETE /auth/account`) et inscrit son id dans `auth.account_deletions`. Toutes les
minutes, `src/account-purge/` lit cette file (`SELECT` seulement, droit accordé par la migration d'Auth), supprime
toutes les lignes de Core de ce compte, une transaction par compte, et note la purge dans `collection.account_purges`.
Un échec est rejoué au passage suivant ; tant qu'Auth n'a pas créé la table, le passage échoue sans rien casser.
`ACCOUNT_PURGE_ENABLED=false` coupe le job. Aucune route. Les tests e2e le coupent toujours
(`test/setup-e2e.ts`) ; les specs de purge appellent `AccountPurgeService` directement.

## Commandes de développement

```sh
npm run build                    # Générer le client Prisma et compiler
npm run lint                     # Analyse statique
npm test -- --runInBand          # Tests unitaires
npm run test:e2e -- --runInBand  # Tests HTTP de bout en bout
npm run test:db                  # Tests contre un vrai PostgreSQL (TEST_DATABASE_URL)
npm run test:import:api          # API réelle + PostgreSQL, stack locale pokeledger-import56 active
npm run format                   # Formater les fichiers TypeScript
```

`npm run build`, `npm test` et `npm run test:e2e` génèrent automatiquement le
client Prisma dans `src/generated/prisma/`, un répertoire non versionné. Ces
tests simulent Prisma et ne nécessitent pas de serveur PostgreSQL.

Les photos binaires sont stockées dans `imageScanned`. La migration de réconciliation
refuse de remplacer des valeurs texte ou des photos contradictoires : elles doivent
alors être réconciliées manuellement sans perte de données. Utiliser `npm run
migrate:deploy`, pas `migrate dev` ni une remise à zéro de cette base.

`npm run test:db` exécute les specs `*-db.e2e-spec.ts` (inventaire, historique, objectifs,
statistiques, estimation, Pokémon, profils, amis, offres et propositions d'échange) contre un vrai
PostgreSQL : le vrai client Prisma, les vraies requêtes et les vraies migrations.
Il est ignoré tant que `TEST_DATABASE_URL` n'est pas défini. Préparer une base
jetable dans cet ordre : (0) les schémas `catalog`, `collection` et `history`,
(1) toutes les migrations du dépôt catalog-sync (de `0_init_catalog` à
`20261118130000_card_prices`, qui crée `catalog.card_prices`),
(2) `test/db/catalog-seed.sql` puis `test/db/card-prices-seed.sql`, (3) les `prisma/migrations/*/migration.sql` de ce
dépôt. Les migrations du catalogue appartiennent à catalog-sync
(`docs/migrations-catalogue.md` chez eux) et passent avant celles de Core.
Les modèles `Card` et `CardPrice` de `prisma/schema.prisma` sont une copie de ceux de catalog-sync :
`prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma`
doit rendre une migration vide.

## Fonctionnalités prévues pour le MVP

L’import CSV avec aperçu, confirmation atomique/idempotente, historique d’import
et export partagé est disponible sur cette branche. Contrats et preuves :
[API inventaire](docs/api-inventaire.md) et [validation P2A26E1-56](docs/import-validation.md).

- Catalogue local synchronisé depuis Cardex (cartes anglaises) ; les identifiants
  de cartes sont ceux du fournisseur (ex. `swsh3-136`), traités comme opaques.
- Inventaire et classeurs virtuels, sans modification des quantités par les
  classeurs. Finitions : `normal`, `holo` et `reverse`.
- Objectifs et wishlist avec leur progression (livrés).
- Historique de la collection (`GET /history/events`, lecture seule) : acquisitions, retraits,
  corrections et imports confirmés.
- Statistiques de la collection (`GET /collection/statistics`, livré).
- Estimation de la collection (`GET /collection/valuation`, livré) : prix `market` TCGplayer par finition,
  lus dans `catalog.card_prices` (écrite par catalog-sync).
- Compatibilité d’échange complète avec une application externe à démontrer
  au-delà des tests du modèle CSV officiel et du format partagé livré ici.
- File `catalog-sync`, avec les travaux `sync` et `verify`.
- Marketplace d'échange (livré) : profil (visibilité `public` ou `private`, privé par défaut, message de contact,
  avatar), demandes d'ami et amis, offres d'échange sur ses possessions, propositions d'échange
  (accepter, refuser, annuler) et contact des deux participants une fois la proposition acceptée. Routes : [routes.md](routes.md#amis-et-profils-publics-p2a26e1-59).
  Pas encore livré : la lecture des classeurs ou de l'inventaire d'un autre compte (la confirmation de l'échange physique, `POST /trade-proposals/:id/complete`, est livrée sans mouvement de stock).

La restauration de l'historique et les notifications push sont hors MVP.
Les prix ne servent qu'à l'estimation de la collection : pas de suivi ni d'historique de prix.

### Portail admin — P2A26E1-206

Le dépôt séparé `pokeledger-admin` vérifie chaque accès protégé via
`GET /admin/session` (session valide, rôle admin, lecture seule de `auth.sessions`).
Contrat détaillé dans `routes.md`. Aucun accès SQL n’est accordé au portail.
