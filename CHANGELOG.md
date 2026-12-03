# Changelog

Toutes les modifications notables de PokeLedger Core API sont consignées ici.
Le format suit [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) et le projet suit le [versionnement sémantique](https://semver.org/lang/fr/).

Pour les routes actuellement disponibles, consulter [routes.md](routes.md).
Les sections de version ci-dessous décrivent l'état historique de chaque version,
pas nécessairement celui du code courant.

## [Non publié]

## [0.3.4] - 2026-12-03

### Ajouté
- Estimation : `price.referencedAtIsReadDate` dans `GET /collection/valuation`, vrai quand la source ne date pas le prix et que `referencedAt` est la date de lecture. Ajout compatible. Exige la migration catalog-sync `20261203120000_card_price_read_date` avant le déploiement.
- Une nouvelle étiquette de version (`v…`) demande la mise en ligne à pokeledger-infra (variable secrète `DEPLOIEMENT_TOKEN`).

## [0.3.3] - 2026-12-02

### Modifié
- Ajouts simultanés dans un même classeur (P2A26E1-216, rencontres 4 et 5) : `POST /binders/:binderId/items` ne compare plus `expectedRevision` (toujours validé, mais une révision périmée ne donne plus `409 REVISION_CONFLICT`). Le classeur est verrouillé avant de calculer la position : deux ajouts concurrents de cartes différentes sont gardés, positions distinctes, révision +1 par ajout. Même carte : une seule entrée (`409 CARD_ALREADY_IN_BINDER` pour une autre finition, inchangé). Le `409 REVISION_CONFLICT` reste pour `PUT /binders/:id`, `PUT /binders/:id/order` et `DELETE /binders/:id/items/:itemId`. Aucune migration. Android : un ajout n'a plus de `409` de révision à gérer.

### Corrigé
- Import CSV jusqu'à 100 000 lignes (P2A26E1-215, rencontres 4 et 5) : un export de plus de 10 000 lignes ou de plus de 1 Mio était refusé à l'import. Limites portées à 100 000 lignes et 32 Mio (`413 IMPORT_TOO_LARGE` au-delà, message avec la limite). La confirmation lit et écrit par lots (au lieu de 3 à 4 requêtes par carte et finition) et l'aperçu ne stocke plus que ce que la confirmation relit. L'export ne charge plus que les colonnes exportées. Aucune migration, format CSV inchangé. À coordonner avec Android (limites vérifiées sur le téléphone avant l'envoi).

## [0.3.2] - 2026-11-26

### Modifié
- Migrations du ticket P2A26E1-211 puis P2A26E1-212 : une vue `collection.owned_cards` est créée puis supprimée, avec son droit de lecture pour `catalog-sync`. Résultat net : aucune vue, et `catalog-sync` n'a aucun droit sur le schéma `collection`, comme dans la 0.3.1. Un test vérifie cet état final.

### Limites connues
- Prix : environ 55 % des cartes n'ont aucun prix TCGplayer chez Cardex (11 810 sur 21 421 le 2026-11-26 ; 57 extensions n'en ont aucun, par exemple `bp` et `tk1a`). La valeur de la collection les affiche « prix inconnu » et les exclut du total. C'est une limite de la source, pas du code. Une seconde source de prix (TCGdex) a été évaluée mais n'est pas retenue pour l'instant.

## [0.3.1] - 2026-11-25

### Ajouté
- Limite de fréquence des vérifications Cardex (P2A26E1-210) : 30 par minute et par compte, réglable par `CATALOG_VERIFY_MAX_PER_MINUTE` (défaut 30 ; valeur absente, non entière ou ≤ 0 ignorée avec un avertissement). Elle couvre les trois chemins qui demandent une vérification à catalog-sync : `POST /collection/items` (carte absente de la base), `POST /collection/items/local` et la recherche précise de `GET /catalog/cards`. Une carte déjà en base ne consomme rien. Au-delà : `429` (`TOO_MANY_REQUESTS`) avec `Retry-After`, sans appeler catalog-sync. Compteur dans Redis si `REDIS_URL` est défini (réutilise le client BullMQ, aucune dépendance ajoutée), sinon en mémoire. Aucun changement du format de réponse, aucune migration.
- Recherche précise vérifiée auprès de Cardex : quand `GET /catalog/cards` (page 1) ne trouve rien et que `setId`, `name` et `number` sont fournis, Core demande à catalog-sync de vérifier la carte chez Cardex puis refait la recherche une fois ; `absent` rend la page vide `200`, une panne rend `503`. Aucun changement du format de réponse, aucune migration.

### Corrigé
- Photos de possession (P2A26E1-207) : `photoUrl` est maintenant un chemin relatif sans `/` initial (`collection/items/{id}/photo?v=<date>`), comme les photos des classeurs partagés. Avant, Core le construisait avec `CORE_PUBLIC_URL` et renvoyait `null` si ce réglage manquait ou était invalide, ce qui masquait des photos existantes. La variable `CORE_PUBLIC_URL` disparaît (code, `.env.example`, README) ; à déployer avec le changement équivalent de pokeledger-infra.
- Classement du scan (P2A26E1-208) : le total de l'extension (secrètes comprises) ne sert plus à départager les cartes, car il n'est pas le total imprimé. Une fraction explicite égale à celle lue passe en premier ; le reste est départagé par numéro Pokédex puis par identifiant. `printedTotal` reste `null` tant qu'aucune source fiable n'est disponible.

## [0.3.0] - 2026-11-25

### Ajouté
- Confirmation d'un échange physique terminé (P2A26E1-198, N3.10, suite de P2A26E1-162) : `POST /trade-proposals/:id/complete` fait passer une proposition `accepted` à `completed`, par le demandeur ou le propriétaire, avec `expectedRevision` ; `completed` est final, `status=completed` liste enfin les propositions terminées, aucun stock n'est modifié. Règles proposées, à valider par la PO ; contrat dans [docs/api-echanges.md](docs/api-echanges.md). Migration `20261124100000_trade_proposal_completed` (valeur d'enum).
- Préférences d'affichage du compte (P2A26E1-200) : `GET` et `PATCH /profiles/me/preferences` (`theme` parmi les 9 Eeveelutions, `darkMode`, `language`), modification partielle, défauts pour les comptes sans préférence. Table `collection.account_preferences`, migration `20261123100000_account_preferences`.
- Purge des données d'un compte supprimé (P2A26E1-199, RM-ACC-11) : toutes les minutes, Core lit `auth.account_deletions` (écrite par Auth, `SELECT` seulement) et supprime, une transaction par compte, profil, liens sociaux, offres et propositions (y compris acceptées), historique, imports, objectifs, classeurs, possessions et photos, cartes locales. Table `collection.account_purges`, migration `20261123120000_account_purges`. `ACCOUNT_PURGE_ENABLED=false` coupe le job.

- Marqueur de scan par acquisition (P2A26E1-201) : chaque événement `acquisition` de `GET /history/events` porte `scanned` (mode de cet ajout, déclaré par le client, `false` s'il est omis). `collection.items.scanned` reste « au moins une acquisition scannée ». Colonne `history.movement_events.scanned`, migration `20261124100000_movement_event_scanned` (événements existants à `false`).

### Corrigé
- Sélecteur de classeurs d'une carte (P2A26E1-188) : `GET /binders?cardId=` ne rendait que les classeurs qui contenaient déjà la carte, ce qui obligeait Android à fusionner deux lectures. Il rend maintenant tous les classeurs du compte ; `possessionIds` ne liste que les possessions de la carte demandée (`[]` sinon). Le filtre `name`, le tri, le format sans `cardId` et l'isolement par compte ne changent pas.
- Tests e2e : le cron de purge des comptes (P2A26E1-199) tournait dans l'`AppModule` des e2e et appelait `prisma.$queryRaw` sur le Prisma simulé à chaque changement de minute, ce qui faisait échouer au hasard les tests qui comptent ces appels. `test/setup-e2e.ts` (`setupFiles` de `test/jest-e2e.json`) met `ACCOUNT_PURGE_ENABLED=false` pour toutes les specs e2e.
- Écritures v2 des classeurs (P2A26E1-187) : `PUT /binders/:id` rejetait `expectedRevision`, `POST` et `DELETE /binders/:id/items` l’ignoraient ou le rejetaient, et les quatre écritures répondaient toujours dans l’ancienne forme. `PUT`, `POST items` (corps) et `DELETE items` (`?expectedRevision=`) comparent maintenant la révision dans la même transaction que la modification et renvoient `409 REVISION_CONFLICT` sans rien modifier si elle est périmée ; sans `expectedRevision`, l’écriture historique reste inchangée. Avec `X-PokeLedger-Binders-Version: 2`, `POST`/`PUT /binders` et `POST`/`DELETE /binders/:id/items` répondent par le détail du classeur. Le retrait d’un lien est transactionnel. Aucune migration.
- Tri `lineage` des classeurs (P2A26E1-190) : une arête entre deux formes de la même espèce (`Eevee V` → `Eevee VMAX`, toutes deux normalisées en `eevee`) était prise pour un cycle, et toute la famille Eevee passait parmi les cartes de lignée inconnue. Ces arêtes sont maintenant ignorées ; l'espèce reste connue et `coverage` la compte.
- Détail v2 des classeurs (P2A26E1-189) : `possession.cover` renvoyait toujours `false`. Il porte maintenant la couverture choisie dans l'inventaire (`PUT /collection/items/{itemId}/cover`), comme les autres lectures de possession.

### Décisions
- Suppression de compte (P2A26E1-199) : les propositions d'échange où le compte participe sont supprimées, même acceptées, y compris chez l'autre participant (option A, décidée le 2026-11-25). Option B à reprendre plus tard : garder les échanges acceptés pour l'autre participant avec « compte supprimé » (changement de base de données avec migration, contrat à valider avec Android, environ 1 à 2 jours).

## [0.2.0-preview] - 2026-11-19

Préversion de développement, pas la version finale. Limites connues : aucun serveur déployé ni HTTPS ; secrets d'exemple dans la pile ; catalogue partiel (10 extensions refusées par la synchro Cardex) ; non vérifié sur appareil réel ni au-delà de 1 000 cartes.

Core passe de l'inventaire à une collection complète : inventaire par extension, statistiques (P2A26E1-47), historique (P2A26E1-43), valeur (P2A26E1-50), import CSV avec aperçu (P2A26E1-56), export CSV, photos et scan, extensions, objectifs, classeurs (réordonnancement atomique), profils, amis et échanges. 904 tests unitaires passent.

### Ajouté
- Profil créé dès la première requête authentifiée d'un compte (P2A26E1-177) : le garde de session appelle `FirstCallProfile`, qui crée le profil (privé, pseudo de la session) puis le mémorise par compte (borné, 10 min, ré-aligné si le pseudo change). Un compte inscrit est trouvé par pseudo sans avoir ouvert Échanges.
- `GET /collection/valuation` (P2A26E1-49) : estimation de la collection au format attendu par l'application (une ligne par possession avec le prix de sa finition en USD ou `missingReason`, total exact ou `null`). Lit `catalog.card_prices`, écrite par catalog-sync.
- Marketplace d'échange (P2A26E1-11, 59, 163, 164, 166) : profil du compte et avatar, demandes d'ami et amis, recherche de comptes par pseudo, offres d'échange (`/trade-offers`), propositions d'échange avec contact après acceptation (`/trade-proposals`) ; migrations `20261118111000_add_profiles`, `20261118120000_trade_offers` et `20261118130000_marketplace_social`. Aucun stock n'est modifié. Détail dans [routes.md](routes.md).
- Copie du modèle `CardPrice` de catalog-sync dans `prisma/schema.prisma` (aucune migration côté Core).

## [0.1.0] - 2026-11-12

Première version de Core API : socle NestJS et Prisma, inventaire, classeurs, catalogue, synchronisation du catalogue, sessions et CI. Version préliminaire (0.x) : le contrat d'API peut encore changer.

### Ajouté

#### Socle et exploitation
- Socle NestJS 12 avec Prisma 7 (adaptateur PostgreSQL et compilateur de requêtes WebAssembly, sans moteur natif).
- `GET /health/live` : vérifie que le processus répond, pas la disponibilité de PostgreSQL.
- Docker : image de déploiement (`Dockerfile`) et `compose.yaml` de développement avec rechargement de `src/` (PR #8) ; test de fumée `test/docker-prisma-smoke.sh` documenté dans le README.
- Migrations : commande `npm run migrate:deploy` et cible Docker `migrate`. Le journal des migrations Prisma est créé d'avance dans le schéma `collection` (`prisma/init-migration-journal.sql`), sinon Prisma refuse de migrer (P3005) car `catalog` contient déjà un autre historique.
- Une seule migration de départ `collection_init`, à la place des sept anciennes qui partaient de tables jamais créées. La table des classeurs est `collection.binders` (`@@map`) ; un test vérifie que chaque modèle a un `@@map`.

#### Sessions et sécurité
- Garde de session : l'utilisateur vient toujours de la session, jamais de l'adresse ni du corps de la requête. La ressource d'un autre utilisateur répond 404 (RM-SEC-02).
- `PgSessionLookup` : lecture seule de `auth.sessions` en production (hash du token, expiration décidée par la base, rôle connu). Core ne modifie jamais le schéma `auth`.
- Hors production, `MockSessionLookup` (jetons `mock-token-user-a` et `mock-token-user-b`), refusé en production. Core plantait au démarrage en production avant l'ajout de `PgSessionLookup`.
- Toutes les routes métier exigent `Authorization: Bearer <jeton>` ; sans jeton valide, 401 `UNAUTHORIZED`.

#### Inventaire (`/collection/items`)
- Une ligne par utilisateur, carte et finition, qui porte la quantité (RM-INV-01). Finitions : `normal`, `holo`, `reverse` (RM-INV-03). Une finition dont `has_*` vaut `false` est refusée (400).
- `POST /collection/items` : ajout cumulatif atomique ; 201 pour une nouvelle possession, 200 pour un cumul. Le champ `scanned` est facultatif et un ajout non scanné ne remet jamais `scanned` à `false`.
- `GET /collection/items` : liste paginée `{ items, page, pageSize, total }` avec les doubles. Filtres combinables : `name`, `setId` (y compris `personal`), `supertype`, `rarity`, `number`, `nationalPokedexNumber`, `secret`, `cardId`, `finish`, `quantity`, `minQuantity`, `doublesOnly`. Tris `name` (défaut), `set`, `rarity`, `quantity`, `quantity_asc`, à sens fixe. Pagination : `page` (1 par défaut), `pageSize` (20 par défaut, 100 au maximum).
- `PATCH /collection/items/:id` : modification de la quantité ou de la finition ; une finition déjà présente est fusionnée sans perte (la quantité saisie remplace celle de la source, puis les lignes fusionnent).
- `DELETE /collection/items/:id` : retire la possession et ses liens aux classeurs, répond `{ id }`.
- Colonne facultative `imageScanned` (texte) sur `collection.items`, ajoutée par la migration `20261111090000_add_item_image_scanned`. Son usage par les routes n'est pas encore documenté.
- `POST /collection/items/local` : carte locale (hors catalogue), créée seulement si catalog-sync répond « absent » (RM-CAT-12). « Trouvée » donne 409, « indisponible » donne 503.

#### Classeurs (`/binders`)
- Un classeur est un lien vers une possession avec une position, sans quantité (RM-BND-09, RM-BND-10). L'inventaire est le classeur par défaut, virtuel.
- Routes : `GET`, `POST`, `PUT` et `DELETE /binders`, plus `GET`, `POST`, `PUT` et `DELETE /binders/:binderId/items`. Supprimer un classeur supprime ses liens, jamais les possessions.
- Contrôle du propriétaire sur toutes les routes. Le déplacement dans un classeur est atomique.

#### Catalogue (`/catalog/cards`)
- `GET /catalog/cards` et `GET /catalog/cards/:id` : cartes officielles et cartes locales de l'utilisateur. Réponse de liste `{ items, page, pageSize, total }`, cartes au format lu par Android. Une carte inconnue donne 404 `CARD_NOT_FOUND`.
- Filtres identiques à ceux de l'inventaire (code commun `src/cards/card-criteria.ts`), plus `type`. La recherche par `name` est partielle et insensible à la casse.
- Vérification d'une carte absente de la base locale auprès de catalog-sync par BullMQ et Redis (job `verify`, 3 secondes au plus) : 404 si absente, 503 si indisponible. `REDIS_URL` est obligatoire en production ; hors production, une doublure répond toujours « absent ».
- Modèles Prisma `Card`, `CatalogSet` et `CatalogSyncRun`, copiés de catalog-sync (écart avec la base nul).

#### Synchronisation du catalogue (PR #27)
- `POST /catalog/verify` : vérifie une carte auprès de catalog-sync par Redis (`found`, `absent` ou `unavailable`) ; session requise.
- `POST /admin/catalog/sync` : publie un travail de synchronisation (`mode` : `full` ou `incremental`) et répond `{ "runId": "..." }` ; session avec rôle `admin`.
- `GET /admin/catalog/sync/:runId` : état, bilan, erreurs et point de reprise du travail (même `runId` que dans `catalog.sync_runs`) ; rôle `admin`.
- Déclenchement automatique : synchronisation `incremental` chaque jour à 03:00 UTC (`@nestjs/schedule`), activée par défaut et désactivable avec `CATALOG_SYNC_SCHEDULE_ENABLED=false`. Redis et le worker catalog-sync doivent être disponibles ; tous les services doivent partager le même `REDIS_URL`.

#### Contrat d'erreurs
- Format commun `{ statusCode, code, message }` sur tout Core. Codes : `VALIDATION_FAILED` (400, avec `errors` par champ : `REQUIRED`, `NOT_INTEGER`, `NOT_POSITIVE`, `TOO_LARGE`, `INVALID`, `NOT_AVAILABLE`), `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CARD_NOT_FOUND`, `ITEM_NOT_FOUND`, `CONFLICT`, `QUANTITY_OVERFLOW` (409), `SERVICE_UNAVAILABLE` (503) et `INTERNAL_ERROR` (500, sans détail).
- Contrat complet et exemples : `docs/api-inventaire.md`.

#### Intégration continue
- Bitbucket Pipelines sur chaque pull request, avec deux étapes en parallèle : « Qualité du code » (lint, build, tests, sans IA) et « Claude review » (revue au format P0 à P3 avec verdict de merge, relue en plusieurs parties pour les gros diffs). Le tout tourne sur les runners auto-hébergés du cours.
- Consignes de revue lues depuis la branche cible (`.claude/review-instructions.md`), pour qu'une PR ne puisse pas modifier les consignes qui jugent son propre diff.

#### Tests
- Tests unitaires et e2e HTTP qui simulent Prisma.
- `npm run test:db` : tests contre un vrai PostgreSQL (`TEST_DATABASE_URL`, ignorés sans cette variable), dont cinq premiers ajouts simultanés qui doivent donner une seule création.

### Modifié
- Alignement du catalogue et de l'inventaire sur le contrat Android, qui est la référence (PR #25) : `GET /collection/items` répond `{ items, ... }` ; une possession a un `id` texte et `duplicates` ; le filtre `pokedex` devient `nationalPokedexNumber` ; plus de paramètre `order` (tris à sens fixe).
- Filtres de carte partagés entre le catalogue et l'inventaire (PR #24). `name` cherche désormais par contenu (avant : égalité exacte) ; `GET /cards` gagne `number`, `pokedex` et `secret`.
- Les paramètres vides (`name=`), répétés ou inconnus sont refusés (400) partout.

### Supprimé
- `GET /cards` et `GET /cards/:id` (alias temporaires), remplacés par `GET /catalog/cards` et `GET /catalog/cards/:id`.
- Les anciens modèles `BinderCard` et `CardState` (jamais appliqués à une base partagée), remplacés par `items` et `binder_cards`.

### Corrigé
- Les caractères `%`, `_` et `\` saisis dans les filtres sont des caractères ordinaires et non des jokers : `name=%` et `setId=%` renvoyaient auparavant toutes les cartes.
- Un entier hors limites 32 bits (par exemple `pokedex`) répond 400 et non 500.
- Un cumul de quantité qui dépasse la limite répond 409 `QUANTITY_OVERFLOW` et non 500. L'erreur se reconnaît par le code Prisma `P2020` ou le SQLSTATE `22003`, et non par un texte dans l'erreur sérialisée (qui produisait de faux 409).
- Le statut 201 ou 200 d'un ajout se lit dans le résultat de l'upsert et non dans une lecture préalable (course entre deux premiers ajouts simultanés).
- Déplacement dans un classeur : un `updateMany` atomique remplace `findFirst` puis `update` ; si le lien disparaît entre-temps, la réponse est 404 et non 500 (`P2025`).
- Vérification Redis : une seule échéance couvre l'ouverture de la connexion, l'envoi du job et l'attente ; une ouverture qui échoue n'est plus conservée (auparavant, Redis injoignable bloquait la requête).
- Fusion de finition sans perte (400 si la finition cible existe déjà) ; la fusion garde `scanned = true` de la cible ; la carte locale est unique et ce contrôle est refait dans la transaction sérialisable.
- Rejeu des conflits d'écriture du pilote PostgreSQL (5 essais, pause aléatoire) et relance de l'erreur d'origine après 3 `P2002`.
- Expiration des sessions décidée par la base (`now()` SQL).
- `GET /binders?name=%` ou `name=_` renvoyait tous les classeurs : le filtre `name` des classeurs échappe désormais `%`, `_` et `\`, comme celui des cartes (`escapeLike`, partagé).
- `PATCH /collection/items/:id` avec `{ "scanned": false }` remettait une possession scannée à `false` : `scanned` ne revient plus jamais à `false`, comme à l'ajout et à la fusion.
- Création d'une carte locale : le nom n'était pas échappé dans la recherche de la carte existante, donc un nom comme `%` ou `M_` pouvait ajouter la quantité à une autre carte locale de même numéro.
- Le filtre `name` de `GET /binders` réutilise la validation partagée (`rejectUnknownQuery`, `textOf`) : message d'erreur uniforme et longueur limitée à 100 caractères.
- Étape de revue Claude : `scripts/prepare-review.mjs` et son test, absents du dépôt, faisaient échouer la revue ; fins de ligne LF rétablies.

### Limites connues
- Pas encore de routes pour les objectifs, l'historique et l'import/export (prévus au MVP).
- Les pull requests ouvertes ne sont pas incluses dans cette version : #26 (wishlist et objective) et #28 (image scan). La PR #27 (déclenchement admin du catalog-sync), mergée dans develop après la création de la branche de release, y est incluse.
- Annoncés comme hors de la PR #25 et pas encore implémentés : `GET /sets`, `GET /pokemon`, `collection/sets`, summary, photo et cover, tri du nom par pertinence, normalisation du numéro de collection.
- Le README décrit encore le projet comme « fondation en développement » : le garder à l'esprit avant une exposition en production.

[0.1.0]: https://bitbucket.org/cstjean/pokeledger-core-api/commits/tag/v0.1.0
