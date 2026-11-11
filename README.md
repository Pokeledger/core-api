# PokeLedger Core API

API métier de PokeLedger, une application Android de gestion de collections de
cartes Pokémon. Ce dépôt contient le socle NestJS de l'API Core ; le service
d'authentification et les workers sont des services distincts.

> **État du projet : en développement.** Le contrat Core ↔ catalog-sync est
> implémenté pour la vérification, le lancement/suivi de synchronisation et la
> lecture des identifiants du catalogue. Les autres domaines métier et l'essai
> intégré avec Auth, PostgreSQL, Redis et Cardex restent à valider; cette API
> n'est pas prête à être exposée en production.

## Architecture cible

L'application Android communique séparément avec Auth pour les comptes et les
jetons, et avec Core pour les fonctionnalités métier. Les services partagent
une base PostgreSQL, organisée par schémas, tandis que Core et le worker
`catalog-sync` utilisent Redis et BullMQ pour la synchronisation du catalogue.

| Composant | Responsabilité prévue |
| --- | --- |
| Auth | Comptes, connexion, renouvellement des jetons et schéma `auth` |
| Core API | Catalogue, collection, objectifs, historique et import/export |
| Worker `catalog-sync` | Seul service à parler à Cardex : synchronisation du catalogue en anglais et vérifications unitaires |

Le worker `catalog-sync` n'est pas exposé publiquement en HTTP. Les travaux
asynchrones (synchronisation) seront suivis par interrogation de leur statut (*polling*).
Core ne parle jamais à Cardex : il lit le catalogue dans la base locale.
Redis n'est pas utilisé par Auth.

Core ne modifie jamais le schéma `auth` et lit seulement `auth.sessions`. Les
routes catalogue vérifient le token reçu dans cette table (hash SHA-256 du token)
et utilisent son `user_id` comme identifiant utilisateur, sans clé étrangère SQL
vers `auth.users`. Contrat : docs/03 §6 du repo d'infra.

Voir [l'architecture backend](docs/PokeLedger-Architecture-Backend.pdf) pour
la description complète. Le [dossier de démarrage](docs/02%20-%20Dossier%20de%20d%C3%A9marrage%281%29.docx)
présente les livrables et contraintes du projet de cours.

## Base de données

La cible est une base PostgreSQL partagée avec les schémas `auth`, `catalog`,
`collection`, `goals` et `history`. Core lit les tables catalogue partagées;
le dépôt catalog-sync maintient leurs migrations, appliquées sous `core_svc`
avant de lancer Core et son worker. Auth reste propriétaire de `auth`.

Le schéma Prisma de ce dépôt décrit le sous-ensemble des cartes utilisé par les
filtres de lecture. Core n'applique pas les migrations catalogue et ne lance
pas `db push` ou d'introspection sur la base partagée.

## Démarrage local

### Prérequis

- Node.js compatible avec les dépendances verrouillées : `^20.19`, `^22.12`
  ou `>=24`, ainsi que npm.
- Une base PostgreSQL et une instance Redis provisionnées par Infra.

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
| `REDIS_URL` | Instance Redis partagée avec catalog-sync, par exemple `redis://localhost:6379` |
| `CATALOG_SYNC_SCHEDULE_ENABLED` | Active le job `incremental` quotidien (défaut : `true`) |

Le port PostgreSQL est configuré dans `DATABASE_URL`. Les routes du catalogue
exigent une session valide dans `auth.sessions`, et les routes de synchronisation
nécessitent également Redis ainsi qu'un worker catalog-sync en fonctionnement.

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

Docker ne démarre que l'API : PostgreSQL doit déjà être accessible. Aucun
schéma ni migration n'est appliqué automatiquement.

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
| `GET /` | `Hello World!` | Route initiale du squelette |
| `GET /health/live` | `{"status":"ok"}` | Vérifie que le processus répond, pas la disponibilité de PostgreSQL |
| `GET /cards` | Identifiants des cartes locales, filtres existants | Session Bearer requise |
| `POST /catalog/verify` | `found`, `absent` ou `unavailable` | Session Bearer requise; publie `verify` sur Redis |
| `POST /admin/catalog/sync` | `{ "runId": "…" }` | Session Bearer avec rôle `admin`; `mode`: `full` ou `incremental` |
| `GET /admin/catalog/sync/:runId` | État, bilan, erreurs et point de reprise | Session Bearer avec rôle `admin` |

Les routes catalogue vérifient le token Bearer en calculant son SHA-256, puis
en lisant uniquement `auth.sessions` (`user_id`, `role`, expiration). Core ne
crée ni ne modifie les sessions. `/auth/*` reste la responsabilité du service
Auth. Le déclenchement automatique incrémental est quotidien à 03:00 UTC et
peut être désactivé avec `CATALOG_SYNC_SCHEDULE_ENABLED=false`.

Pour lire le catalogue après une synchronisation, fournir le token de session :

```sh
curl -H "Authorization: Bearer $TOKEN" 'http://localhost:3000/cards'
```

Les paramètres de requête `name`, `setId`, `rarity`, `supertype` et `type`
filtrent par correspondance exacte, sans distinction de casse. Plusieurs
filtres sont combinés avec « et » ; `type` correspond à un élément du tableau
`types`. Les autres paramètres de requête sont refusés. Les requêtes filtrées
supposent que les colonnes correspondantes existent dans `catalog.cards`.
Le filtre `type` est appliqué en mémoire après les autres filtres en base.

Tous les services Core et catalog-sync doivent partager le même `REDIS_URL`.
Core insère le journal `catalog.sync_runs` en état `queued` avant de publier le
job; catalog-sync conserve le même `runId` pour la reprise et le bilan.

## Commandes de développement

```sh
npm run build                    # Générer le client Prisma et compiler
npm run lint                     # Analyse statique
npm test -- --runInBand          # Tests unitaires
npm run test:e2e -- --runInBand  # Tests HTTP de bout en bout
npm run format                   # Formater les fichiers TypeScript
```

`npm run build`, `npm test` et `npm run test:e2e` génèrent automatiquement le
client Prisma dans `src/generated/prisma/`, un répertoire non versionné. Les tests
unitaires mockent PostgreSQL et Redis; le parcours complet doit être validé avec
la stack Infra et une session Auth réelle.

## Fonctionnalités prévues pour le MVP

- Catalogue local synchronisé depuis Cardex (cartes anglaises) ; les identifiants
  de cartes sont ceux du fournisseur (ex. `swsh3-136`), traités comme opaques.
- Inventaire et classeurs virtuels, sans modification des quantités par les
  classeurs. Finitions prévues : `normal`, `holo` et `reverse`.
- Objectifs, progression, historique et statistiques.
- Import/export (module de Core, requêtes synchrones) : prévisualisation de
  l'import, confirmation, puis application par fusion ; format de fichier à
  prouver sur une application externe.
- File `catalog-sync`, avec les travaux `sync` et `verify`.

Les prix, les amis, la restauration de l'historique et les notifications push
sont hors MVP.
