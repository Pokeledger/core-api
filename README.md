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

| Composant | Responsabilité prévue |
| --- | --- |
| Auth | Comptes, connexion, renouvellement des jetons et schéma `auth` |
| Core API | Catalogue, collection, objectifs, historique et import/export |
| Worker `catalog-sync` | Seul service à parler à Cardex : synchronisation du catalogue en anglais et vérifications unitaires |

Le worker `catalog-sync` n'est pas exposé publiquement en HTTP. Les travaux
asynchrones (synchronisation) seront suivis par interrogation de leur statut (*polling*).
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

Le schéma Prisma de ce dépôt décrit les cartes du catalogue et les modèles
`Binder`, `BinderCard` et `CardState` du schéma `collection`. Les autres
champs indicatifs issus d'un exemple JSON restent ignorés par le client. Ces
définitions ne créent aucune table par elles-mêmes. Une migration de renommage
des anciens objets est préparée, mais n'a pas été appliquée. Ne lancez pas de
migration, de `db push` ni d'introspection sur une base partagée avant d'avoir
défini les responsabilités avec les autres services et vérifié les noms
physiques attendus.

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

Le port PostgreSQL est configuré dans `DATABASE_URL`. La recherche interne
par identifiant suppose une table existante `catalog.cards` avec une colonne
`id` ; aucune table n'est créée par cette API et aucune route métier n'est
encore exposée.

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
| `GET /:userId/binder?name=...` | Liste les classeurs de l'utilisateur, filtre optionnel sur le nom | Développement uniquement |
| `GET /:userId/binder/:binderId` | Détail d'un classeur de l'utilisateur | Développement uniquement |
| `POST /:userId/binder` | Crée un binder (`name`, `complete`) | Développement uniquement |
| `PUT /:userId/binder/:binderId` | Modifie un binder | Développement uniquement |
| `DELETE /:userId/binder/:binderId` | Supprime un binder | Développement uniquement |
| `GET /binder/:binderId/cards?name=...&state=...&scanned=true` | Liste les cartes avec filtres optionnels par nom, état et statut scanné | Développement uniquement |
| `GET /binder/:binderId/cards/:binderCardId` | Détail d'une carte du binder | Développement uniquement |
| `POST /binder/:binderId/cards` | Ajoute une carte (`cardId`, `scanned`, `quantity`, `state` ou `states` optionnel) | Développement uniquement |
| `POST /binder/:binderId/manual-cards` | Ajoute une carte hors catalogue (`name`, `scanned`, `quantity`; `setName` et `number` facultatifs) | Développement uniquement |
| `PUT /binder/:binderId/cards/:binderCardId` | Modifie l'association carte-binder | Développement uniquement |
| `DELETE /binder/:binderId/cards/:binderCardId` | Retire une carte du binder | Développement uniquement |
| `POST /binder/:binderId/cards/:binderCardId/states` | Ajoute un état et sa quantité (`state`, `quantity`) | Développement uniquement |
| `PUT /binder/:binderId/cards/:binderCardId/states/:cardStateId` | Modifie un état ou sa quantité | Développement uniquement |
| `DELETE /binder/:binderId/cards/:binderCardId/states/:cardStateId` | Retire un état | Développement uniquement |

Ces routes ne sont pas protégées. Pour activer les routes classeur localement,
définissez `NODE_ENV=development` et
`ENABLE_UNPROTECTED_BINDERS_ROUTE=true`. Elles sont masquées dans les autres
environnements et ne doivent pas être exposées en production avant
l'implémentation du guard de session. Par défaut, aucune route métier ni route
`/auth/*` n'est disponible.

Les paramètres `userId` doivent être des UUID et `binderId`, `binderCardId`
et `cardStateId` des entiers. Les routes interrogent les tables
`collection.Binder`, `collection.BinderCard` et `collection.CardState`.
`CardState` référence un `BinderCard` via `binderCardId`; une association peut
donc porter plusieurs états et quantités d'état. Les états autorisés sont
`normal`, `holographique`, `reverse-holo` et `full-holo`. Le retrait d'une
association supprime aussi ses états en cascade. La somme des quantités des
états est vérifiée lors de l'ajout ou de la modification d'un état ainsi que
lors de la modification de la quantité de la carte. Ces écritures utilisent des transactions sérialisables
pour prévenir les dépassements dus aux mises à jour concurrentes.
À l'ajout d'une carte, son état initial est `normal` par défaut et sa quantité
égale celle de `BinderCard`. Le champ optionnel `state` choisit un seul état
pour toute la quantité. Pour répartir la quantité entre plusieurs états,
envoyez plutôt `states`, un tableau d'objets `{ state, quantity }` avec des états
distincts. La somme de leurs quantités doit être inférieure ou égale à la
quantité de `BinderCard`. Une même association ne peut pas avoir deux lignes
`CardState` pour le même état. Répéter l'ajout de la même carte dans un binder
augmente la quantité de l'association existante et ajoute les quantités à
chaque état correspondant; un état manquant est créé. Dans ce cas, `scanned`
prend la valeur du dernier ajout. Répéter l'ajout d'un état via la route
`/states` incrémente aussi la quantité de cet état existant.
Les quantités doivent être des entiers strictement positifs.
`POST /binder/:binderId/cards` vérifie que `cardId` existe dans le catalogue
et renvoie 404 sinon. Une carte absente du catalogue doit être ajoutée par
`POST /binder/:binderId/manual-cards`; elle est enregistrée avec `name`
obligatoire et `setName`/`number` facultatifs, sans créer d'entrée catalogue.
Le filtre `name` de la liste des binders cherche dans `Binder.name`. Dans la
liste des cartes, `name` recherche dans `catalog.cards` et dans les noms des
cartes saisies manuellement, `state` recherche dans l'état de
`collection.CardState` (valeur exacte parmi les quatre états autorisés), et
`scanned` accepte `true` ou `false`. La recherche de nom est partielle et
insensible à la casse.

Pour expérimenter localement, une route temporaire non protégée peut être
activée avec `NODE_ENV=development` et `ENABLE_UNPROTECTED_CARDS_ROUTE=true`.
Elle suppose que `catalog.cards` existe déjà et ne doit pas être exposée en
production. Sans paramètre, la réponse contient tous les identifiants `id`
déclarés dans le modèle Prisma, sans pagination :

```sh
curl 'http://localhost:3000/cards'
```

Les paramètres de requête `name`, `setId`, `rarity`, `supertype` et `type`
filtrent par correspondance exacte, sans distinction de casse. Plusieurs
filtres sont combinés avec « et » ; `type` correspond à un élément du tableau
`types`. Les autres paramètres de requête sont refusés. Les requêtes filtrées
supposent que les colonnes correspondantes existent dans `catalog.cards`.
Le filtre `type` est appliqué en mémoire après les autres filtres en base.

Sans ces deux variables, `GET /cards` renvoie une réponse 404.

## Commandes de développement

```sh
npm run build                    # Générer le client Prisma et compiler
npm run lint                     # Analyse statique
npm test -- --runInBand          # Tests unitaires
npm run test:e2e -- --runInBand  # Tests HTTP de bout en bout
npm run format                   # Formater les fichiers TypeScript
```

`npm run build`, `npm test` et `npm run test:e2e` génèrent automatiquement le
client Prisma dans `src/generated/prisma/`, un répertoire non versionné. Les
tests actuels ne nécessitent pas de serveur PostgreSQL et ne vérifient pas de
connexion réelle à la base.

## Fonctionnalités prévues pour le MVP

- Catalogue local synchronisé depuis Cardex (cartes anglaises) ; les identifiants
  de cartes sont ceux du fournisseur (ex. `swsh3-136`), traités comme opaques.
- Inventaire et classeurs virtuels, sans modification des quantités par les
  classeurs. Finitions : `normal`, `holographique`, `reverse-holo` et `full-holo`.
- Objectifs, progression, historique et statistiques.
- Import/export (module de Core, requêtes synchrones) : prévisualisation de
  l'import, confirmation, puis application par fusion ; format de fichier à
  prouver sur une application externe.
- File `catalog-sync`, avec les travaux `sync` et `verify`.

Les prix, les amis, la restauration de l'historique et les notifications push
sont hors MVP.
