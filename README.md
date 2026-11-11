# PokeLedger Core API

API métier de PokeLedger, une application Android de gestion de collections de
cartes Pokémon. Ce dépôt contient le socle NestJS de l'API Core ; le service
d'authentification et les workers sont des services distincts.

> **État du projet : fondation en développement.** Les fonctionnalités
> métier, la protection par session, Redis et les workers ne sont pas encore
> implémentés. Cette API n'est pas prête à être exposée en production.

## Architecture cible

L'application Android communique séparément avec Auth pour les comptes et les
jetons, et avec Core pour les fonctionnalités métier. Les services partagent
une base PostgreSQL, organisée par schémas, tandis que Core et le worker
`catalog-sync` utilisent Redis et BullMQ pour la synchronisation du catalogue.

| Composant             | Responsabilité prévue                                                                               |
| --------------------- | --------------------------------------------------------------------------------------------------- |
| Auth                  | Comptes, connexion, renouvellement des jetons et schéma `auth`                                      |
| Core API              | Catalogue, collection, objectifs, historique et import/export                                       |
| Worker `catalog-sync` | Seul service à parler à Cardex : synchronisation du catalogue en anglais et vérifications unitaires |

Le worker `catalog-sync` n'est pas exposé publiquement en HTTP. Les travaux
asynchrones (synchronisation) seront suivis par interrogation de leur statut (_polling_).
Core ne parle jamais à Cardex : il lit le catalogue dans la base locale.
Redis n'est pas utilisé par Auth.

Core ne modifie jamais le schéma `auth` et lit seulement `auth.sessions`. Les futures routes métier
vérifieront le token reçu dans cette table (hash du token) et utiliseront son `user_id` comme
identifiant utilisateur, sans clé étrangère SQL vers `auth.users`. Contrat : docs/03 §6 du repo d'infra.
Le guard reste à implémenter.

Voir [l'architecture backend](docs/PokeLedger-Architecture-Backend.pdf) pour
la description complète. Le [dossier de démarrage](docs/02%20-%20Dossier%20de%20d%C3%A9marrage%281%29.docx)
présente les livrables et contraintes du projet de cours.

## Base de données

La cible est une base PostgreSQL partagée avec les schémas `auth`, `catalog`,
`collection`, `goals` et `history`. Les modèles et migrations métier sont
gérés par des dépôts ou services distincts. Leur mécanisme de partage avec
Core et les droits d'accès par service restent à définir.

Le schéma Prisma de ce dépôt décrit les cartes du catalogue, les modèles
`Item`, `Binder` et `BinderCard` du schéma `collection`, ainsi que les modèles
`Objective` et `ObjectiveCard` du schéma `goals`. `collection.items` porte la
quantité (une ligne par utilisateur, carte et finition) ; `binder_cards` n'est
qu'un lien vers une possession avec sa position. Les objectifs sont liés à un
classeur facultatif, à une extension, et leurs cartes au catalogue.
L'inventaire est le classeur par défaut, virtuel : il n'a aucune ligne dans
`Binder`. Les autres champs indicatifs issus d'un exemple JSON restent ignorés
par le client. Les migrations se lancent avec
`npm run migrate:deploy` (ou l'image Docker cible `migrate`), avec la
connexion `core_svc`, **après** les migrations du catalogue (repo catalog-sync). Ne lancez
pas de `db push` ni d'introspection sur une base partagée.

### Routes objectifs et wishlist

Toutes les routes exigent une session authentifiée. L'utilisateur est déterminé
par la session, jamais par un `userId` fourni dans le corps :

| Méthode  | Route            | Corps                                                                                                                                           |
| -------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/sets`          | —                                                                                                                                               |
| `GET`    | `/goals`         | —                                                                                                                                               |
| `GET`    | `/goals/missing` | —                                                                                                                                               |
| `GET`    | `/goals/:id`     | —                                                                                                                                               |
| `POST`   | `/goals`         | `{ "name": "...", "kind": "wishlist", "defaultPriority": "medium", "targets": [{ "cardId": "...", "targetQuantity": 1, "priority": "high" }] }` |
| `PATCH`  | `/goals/:id`     | `{ "name": "...", "targets": [...] }`                                                                                                           |
| `DELETE` | `/goals/:id`     | —                                                                                                                                               |

La wishlist du frontend est un objectif de type `wishlist`; les autres types
acceptés sont `set` et `custom`. Pour `kind: "set"`, `setId` est obligatoire et
les cartes de base de l'extension sont ajoutées automatiquement. Les routes
historiques `POST /wishlist` et `DELETE /wishlist/:id` restent disponibles pour
compatibilité, mais ne sont pas utilisées par le contrat frontend.

Les cartes ciblées et les objectifs ne sont visibles que par le propriétaire.
`owned` et la progression sont recalculés à partir de l'inventaire à chaque
lecture. Les erreurs de validation retournent `errors` avec le champ et le code
attendus par l'application.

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

| Variable       | Description                                                                                   |
| -------------- | --------------------------------------------------------------------------------------------- |
| `DATABASE_URL` | URL PostgreSQL, par exemple `postgresql://utilisateur:mot-de-passe@localhost:5432/pokeledger` |
| `PORT`         | Port HTTP ; `3000` par défaut                                                                 |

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

| Méthode et route                          | Réponse                                                                                                                                                    | Portée                                                              |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `GET /`                                   | `Hello World!`                                                                                                                                             | Route initiale du squelette                                         |
| `GET /health/live`                        | `{"status":"ok"}`                                                                                                                                          | Vérifie que le processus répond, pas la disponibilité de PostgreSQL |
| `POST /collection/items`                  | Ajoute une carte à l'inventaire (`cardId`, `finish`, `quantity`, `scanned` facultatif) ; la quantité s'additionne si la carte et la finition existent déjà | Session                                                             |
| `POST /collection/items/local`            | Crée une carte locale (hors catalogue) et l'ajoute à l'inventaire (`name`, `number`, `setId`, `finish`, `quantity`) ; refusée si catalog-sync la trouve    | Session                                                             |
| `GET /collection/items`                   | Liste paginée de l'inventaire avec les doubles (`quantity - 1`, par carte et finition)                                                                     | Session                                                             |
| `PATCH /collection/items/:id`             | Modifie la quantité ou la finition ; une finition déjà présente est fusionnée sans perte                                                                   | Session                                                             |
| `DELETE /collection/items/:id`            | Retire la possession et ses liens aux classeurs                                                                                                            | Session                                                             |
| `GET /binders?name=...`                   | Liste les classeurs de l'utilisateur                                                                                                                       | Session                                                             |
| `POST /binders`                           | Crée un classeur (`name`, `complete`)                                                                                                                      | Session                                                             |
| `GET /binders/:binderId`                  | Détail d'un classeur                                                                                                                                       | Session                                                             |
| `PUT /binders/:binderId`                  | Modifie un classeur                                                                                                                                        | Session                                                             |
| `DELETE /binders/:binderId`               | Supprime le classeur et ses liens, jamais les possessions                                                                                                  | Session                                                             |
| `GET /binders/:binderId/items`            | Possessions du classeur, dans l'ordre manuel                                                                                                               | Session                                                             |
| `POST /binders/:binderId/items`           | Lie une possession (`itemId`) à la fin du classeur, sans doublon                                                                                           | Session                                                             |
| `PUT /binders/:binderId/items/:itemId`    | Change la position (`position`)                                                                                                                            | Session                                                             |
| `DELETE /binders/:binderId/items/:itemId` | Retire le lien, sans toucher à la quantité                                                                                                                 | Session                                                             |

Ces routes exigent `Authorization: Bearer <jeton>`. Sans jeton valide, la réponse
est `401 UNAUTHORIZED`. L'identifiant de l'utilisateur vient toujours de la session
et jamais de l'adresse ni du corps de la requête ; la ressource d'un autre
utilisateur répond `404`. En production (`NODE_ENV=production`), les sessions sont
lues en lecture seule dans `auth.sessions` (`PgSessionLookup`) : la table doit
exister, donc Auth (migration des sessions) doit avoir tourné avant. Hors production,
un faux fournisseur (`MockSessionLookup`) reste utilisé : le jeton `mock-token-user-a`
donne l'utilisateur A et `mock-token-user-b` l'utilisateur B. Le choix se fait dans
`src/auth-guard/auth-guard.module.ts`.
Par défaut, aucune route `/auth/*` n'est disponible.

Finitions : `normal`, `holo` et `reverse` seulement. Quantité : entier supérieur
ou égal à 1. Une finition dont la colonne `has_normal`, `has_holo` ou
`has_reverse` vaut `false` est refusée (`400`) ; une valeur vide (inconnue)
accepte les trois finitions. Une carte retirée du catalogue (`status = retired`)
répond `409`. La carte locale d'un autre compte répond `404`.

Une carte absente de la base locale déclenche une vérification auprès de
catalog-sync par Redis (job `verify`, trois secondes au plus) : `absent` donne
`404`, `unavailable` (panne, quota, délai dépassé) donne `503`. La file et les
messages sont ceux du worker de catalog-sync. `REDIS_URL` est obligatoire en
production ; hors production, sans `REDIS_URL`, une doublure répond toujours
`absent` (`StubCatalogVerifier`) et un avertissement est journalisé.

Carte locale (RM-CAT-12) : `POST /collection/items/local` demande à catalog-sync de
chercher la carte par `setId`, `name` et `number`. Seul `absent` autorise la
création : `found` répond `409` (utiliser l'identifiant de la carte), `unavailable`
répond `503`. La carte créée appartient au compte, n'a ni identifiant fournisseur ni
set officiel (`setId` ne sert qu'à la vérification) et ne compte jamais dans la
complétion d'un set. Recréer la même carte (nom et numéro) réutilise la carte
existante du compte.

Filtres de `GET /collection/items`, tous combinables : `name`, `setId`,
`supertype`, `rarity`, `number` (numéro de collection), `pokedex` (numéro national),
`secret` (`true`/`false`), `finish`, `minQuantity`, `doublesOnly`. Tri : `sort`
(`set`, `name`, `quantity`) et `order` (`asc`, `desc`). Le tri par défaut est le set
puis le numéro de collection ; le numéro étant un texte, l'ordre est alphabétique
(`1`, `170`, `2`). Pagination : `page` (1 par défaut) et `pageSize` (20 par défaut,
100 au maximum). Une carte dont `is_secret` est vide n'est pas comptée comme secrète.

Toutes les erreurs ont le même format que les autres services :
`{ "statusCode": 404, "code": "NOT_FOUND", "message": "..." }`. Les codes sont
`VALIDATION_FAILED` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404),
`CONFLICT` (409), `SERVICE_UNAVAILABLE` (503) et `INTERNAL_ERROR` (500, sans détail).
Le contrat complet, avec des exemples, est dans
[docs/api-inventaire.md](docs/api-inventaire.md).

Les paramètres `id`, `binderId` et `itemId` doivent être des entiers. Le filtre
`name` de `GET /binders` cherche dans le nom du classeur ; dans l'inventaire il
cherche dans le nom de la carte du catalogue. La recherche de nom est partielle
et insensible à la casse.

Les routes `GET /cards` et `GET /cards/:id` exigent une session valide.
Elles donnent accès aux cartes officielles et aux cartes locales appartenant
à l'utilisateur. Une carte absente ou appartenant à un autre compte donne
`404`. La liste contient uniquement les identifiants, triés par `id` ;
le détail contient toutes les colonnes de la carte :

```sh
curl 'http://localhost:3000/cards' -H "Authorization: Bearer $TOKEN"
curl 'http://localhost:3000/cards?page=2&pageSize=50' -H "Authorization: Bearer $TOKEN"
curl 'http://localhost:3000/cards/swsh3-136' -H "Authorization: Bearer $TOKEN"
```

La liste utilise `page` (entier à partir de 1, défaut 1) et `pageSize` (entier
de 1 à 100, défaut 20). Les pages au-delà des résultats retournent `[]`.

Les paramètres de requête `name`, `setId`, `rarity`, `supertype` et `type`
filtrent par correspondance exacte, sans distinction de casse. Plusieurs
filtres sont combinés avec « et » ; `type` correspond à un élément du tableau
`types`. Les autres paramètres de requête sont refusés. Les requêtes filtrées
supposent que les colonnes correspondantes existent dans `catalog.cards`.
Le filtre `type` est appliqué en mémoire après les autres filtres en base.

Exemple de réponse pour la liste : `[{"id":"swsh3-136"}]`.
Le détail retourne les champs `id`, `providerId`, `ownerId`, `setId`, `name`,
`collectionNumber`, `pokedexNumbers`, `rarity`, `supertype`, `types`, `subtypes`,
`evolvesFrom`, `imageSmall`, `imageLarge`, `isSecret`, `hasNormal`, `hasHolo`,
`hasReverse`, `status` et `updatedAt`. Les données inconnues restent `null`.

## Commandes de développement

```sh
npm run build                    # Générer le client Prisma et compiler
npm run lint                     # Analyse statique
npm test -- --runInBand          # Tests unitaires
npm run test:e2e -- --runInBand  # Tests HTTP de bout en bout
npm run test:db                  # Tests contre un vrai PostgreSQL (TEST_DATABASE_URL)
npm run format                   # Formater les fichiers TypeScript
```

`npm run build`, `npm test` et `npm run test:e2e` génèrent automatiquement le
client Prisma dans `src/generated/prisma/`, un répertoire non versionné. Ces
tests simulent Prisma et ne nécessitent pas de serveur PostgreSQL.

`npm run test:db` exécute `test/inventory-db.e2e-spec.ts` contre un vrai
PostgreSQL : le vrai client Prisma, les vraies requêtes et les vraies migrations.
Il est ignoré tant que `TEST_DATABASE_URL` n'est pas défini. Préparer une base
jetable dans cet ordre : (1) la migration `0_init_catalog` du dépôt catalog-sync,
(2) `test/db/catalog-seed.sql`, (3) les `prisma/migrations/*/migration.sql` de ce
dépôt. Les migrations du catalogue appartiennent à catalog-sync
(`docs/migrations-catalogue.md` chez eux) et passent avant celles de Core.
Le modèle `Card` de `prisma/schema.prisma` est une copie de celui de catalog-sync :
`prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma`
doit rendre une migration vide.

## Fonctionnalités prévues pour le MVP

- Catalogue local synchronisé depuis Cardex (cartes anglaises) ; les identifiants
  de cartes sont ceux du fournisseur (ex. `swsh3-136`), traités comme opaques.
- Inventaire et classeurs virtuels, sans modification des quantités par les
  classeurs. Finitions : `normal`, `holo` et `reverse`.
- Objectifs, progression, historique et statistiques.
- Import/export (module de Core, requêtes synchrones) : prévisualisation de
  l'import, confirmation, puis application par fusion ; format de fichier à
  prouver sur une application externe.
- File `catalog-sync`, avec les travaux `sync` et `verify`.

Les prix, les amis, la restauration de l'historique et les notifications push
sont hors MVP.
