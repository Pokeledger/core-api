# AGENTS.md

## Contexte du projet (commun à tous les repos PokeLedger)

PokeLedger est une application Android (Kotlin/Compose) pour inventorier sa collection de cartes
Pokémon (scan OCR), l'organiser en classeurs virtuels et suivre ses objectifs. Projet de session 5
(420-5B6-ST, Équipe 1). Le **repo d'orchestration** `pokeledger-infra` contient la documentation
complète et la stack Docker (`./start-all.sh`).

```
  App Android ──► AUTH (comptes, sessions)      ──┐
       │                                         ├─► PostgreSQL (auth · catalog · collection · goals · history)
       └───────► CORE (tout le métier) ──► Redis ──► catalog-sync ──► CARDEX (API externe)
```

**Règles à ne jamais enfreindre**
1. L'app parle seulement à **Auth** et **Core**. Jamais à catalog-sync.
2. **Core ne parle jamais à Cardex.** Seul catalog-sync lui parle (lots et vérifications unitaires).
3. Core lit le catalogue dans **notre base**, pas sur Cardex.
4. Authentification par **session en base** (pas de JWT) : Auth crée une ligne dans `auth.sessions` (hash du token, `user_id`, `role`, expiration) ; Core vérifie le token en **lecture seule** dans cette table (`SELECT` sur `auth.sessions` uniquement, jamais `auth.users`, jamais d'écriture). `role` = `user` | `admin`.
   Pas de clé étrangère SQL vers `auth.users`. Détail : docs/03 §6 du repo d'infra.
5. Un schéma Postgres par domaine, **un rôle par service** ; **seul Auth** touche `auth`.
6. Import/export = **module de Core** (requêtes synchrones). Il n'y a pas de worker import-export.
7. Finitions : **`normal`, `holo`, `reverse`** seulement. Doubles = `max(quantité − 1, 0)` **par carte ET finition**.
8. Numéro Pokédex ≠ numéro de collection ≠ identifiant fournisseur : ne jamais les substituer.
9. Ne rien inventer : donnée absente = signalée. Sujet ouvert (voir « points ouverts ») = on propose et on demande.

**Documentation de référence** (repo `pokeledger-infra`, branche `develop`)
- [Règles métier (IDs `RM-*`, source de vérité)](https://bitbucket.org/cstjean/pokeledger-infra/src/develop/docs/02-regles-metier.md)
- [Architecture et workflows](https://bitbucket.org/cstjean/pokeledger-infra/src/develop/docs/03-architecture.md)
- [Glossaire](https://bitbucket.org/cstjean/pokeledger-infra/src/develop/docs/08-glossaire.md) · [Points ouverts](https://bitbucket.org/cstjean/pokeledger-infra/src/develop/docs/09-points-ouverts.md) · [Résumé d'architecture](https://bitbucket.org/cstjean/pokeledger-infra/src/develop/docs/architecture-resume.md)

**Conventions d'équipe** : prose en français, code et identifiants en anglais · branches `develop` (dev) / `main`
(production taguée) · branches de travail préfixées par la clé Jira `P2A26E1-<n>` · une PR approuvée par un collègue
**et** un agent IA, CI verte · définition de terminé : critères vérifiés avec preuve, tests et analyse au terminal et en CI,
vérification par requêtes API, doc et contrats à jour · ne jamais déclarer testé ce qui ne l'a pas été.

---

## Ce repo : `pokeledger-core-api`

Core vérifie la session (`auth.sessions`, lecture seule), expose le métier (catalogue, inventaire, classeurs, objectifs, historique, statistiques, import/export,
profils, amis, offres et propositions d'échange, routes `/admin/*` réservées au rôle `admin`) et lit le catalogue dans la base locale. Règles métier : `RM-CAT`, `RM-SCN`, `RM-INV`,
`RM-BND`, `RM-GOL`, `RM-HIS`, `RM-STA`, `RM-IMX`, `RM-SOC`, `RM-SEC-04/06`, `RM-ACC-14/15`. Le reste de ce fichier est propre à Core (en anglais).


## Project context

PokeLedger is an Android application for managing Pokémon card collections.
This repository is the NestJS Core API, not the Auth service or a worker.
Read `docs/PokeLedger-Architecture-Backend.pdf` for the target architecture
and `README.md` for the current implementation and setup. The project-start
document in `docs/` describes course deliverables, not an API specification.
Do not treat planned features as already implemented.

## Architecture boundaries

- Auth and Core are separate NestJS deployments. Auth alone handles accounts,
  login, sessions and the `auth` PostgreSQL schema. Core must not write `auth.*`, must read
  only `auth.sessions` and `auth.account_deletions` (SELECT, never `auth.users`) and must not expose `/auth/*` endpoints.
  Account deletion (P2A26E1-199): Auth deletes the account and queues its id in `auth.account_deletions`;
  `src/account-purge/` purges every Core row of that id once a minute (one transaction per account) and records it in
  `collection.account_purges`. A new table holding a user id must be added to `AccountPurgeService.purgeUser` and to
  `test/account-purge-db.e2e-spec.ts` (the test fails otherwise).
- Core handles catalog, collection, goals, history, **import/export (a Core module)** and the **social marketplace**
  (profiles, friends, trade offers, trade proposals: `src/profiles/`, `src/social/`, `src/friends/`, `src/trade-offers/`,
  `src/trade-proposals/`).
  `catalog-sync` is a separate worker, not exposed over HTTP. **Core never calls Cardex**:
  it reads the local `catalog` schema and asks catalog-sync (Redis job `verify`) to check Cardex.
- The target is one PostgreSQL database with domain schemas (`auth`, `catalog`,
  `collection`, `goals`, `history`) and one Redis instance for BullMQ queues.
  Auth does not use Redis. Jobs use polling in the MVP.
- Core **owns** the `catalog`, `collection`, `goals` and `history` schemas and runs their migrations
  **with the `core_svc` role** (the workers' privileges rely on `DEFAULT PRIVILEGES FOR ROLE core_svc`).
  The Prisma schema holds a COPY of the catalog models of the catalog-sync repository (`Card`,
  `CatalogSet`, `CardPrice`, `CatalogSyncRun`: keep it identical, `prisma migrate diff` must stay empty; catalog-sync
  maintains the catalog migrations, which run before Core's) and the `collection` models `Item`, `Binder`, `BinderCard` and `InventoryImport`, the
  `history` models `ImportEvent` and `MovementEvent`, and the `goals` models `Objective` and `ObjectiveCard` (a wishlist is an objective of kind
  `wishlist`; progress is never stored, it is computed at every read). `collection.items` holds the single quantity, one row per (user, card, finish)
  (RM-INV-01, RM-BND-10); `binder_cards` is only a link plus a `position`. The inventory is the
  virtual default binder (RM-BND-09): it has no row in `Binder`. `history.movement_events` holds one
  event per validated acquisition, removal or correction, written in the same transaction as the
  mutation (RM-HIS-03); an acquisition carries `scanned`, the add mode declared by the client
  (P2A26E1-201; `collection.items.scanned` stays the sticky "at least one scanned acquisition"),
  and `history.import_events` one per confirmed import (RM-HIS-02). Both take
  their `id` from the same sequence `history.event_id_seq`, so an id is never shared and the order
  (date, then id) stays total. `GET /history/events` (one controller, `src/history/`) reads both as one
  flow; the contract is the frontend's `docs/api/history.md`.
  The marketplace models also live in schema `collection` (migrations `20261118111000_add_profiles`,
  `20261118120000_trade_offers`, `20261118130000_marketplace_social`): `Profile` (`id` = the Auth user id, **no SQL foreign key to
  `auth.users`**; created on first use from the session, `username` copied from `auth.sessions`; `visibility`
  `public` | `private`, default `private`; `displayName`, `contactMessage`, avatar bytes, `revision`), `FriendRequest`, `Friendship`
  (one row per pair, `userLowId < userHighId`), `TradeOffer`, `TradeProposal` and `TradeProposalCard` (a snapshot of the cards
  offered in return). Visibility is decided in one place, `SocialGraphService`: a public profile is seen by every signed-in account,
  a private one by its friends, everyone sees their own; offers follow their owner's profile. **Nothing in the marketplace ever
  changes `collection.items`** (an offer, a proposal, an acceptance or a completion never moves stock). A trade contact (`GET /trade-proposals/:id/contact`)
  is shown only to the two participants of an **accepted** proposal (`accepted` -> `completed` by either participant through `POST /trade-proposals/:id/complete`, P2A26E1-198; contract in `docs/api-echanges.md`) and comes from Core's `Profile`, never from `auth.users`.
  Contracts: the frontend's `docs/api/trades-contract.md`, `social-contract.md` and `profile-contract.md`; routes in `routes.md`.
  Migrations run with
  `npm run migrate:deploy` (Docker target `migrate`) as `core_svc`, after catalog-sync's. The journal
  lives in schema `collection` and is created first by `prisma/init-migration-journal.sql`
  (Prisma otherwise fails with P3005 because `catalog` holds another history). Do not push a schema
  or introspect a shared database. Auth owns `auth.*`.
- Core must authenticate requests with the bearer token: SHA-256 hash it, then
  `SELECT user_id, username, role FROM auth.sessions WHERE token_hash = $1 AND expires_at > now()`
  (no row => 401). `user_id` is the business user ID; `username` is the account's pseudo, copied into the session
  by Auth (immutable), so Core never needs `auth.users` (no email either). Never add a cross-service SQL foreign key to
  `auth.users`. Contract: infra docs 03 §6. No `JWT_SECRET` anymore. The guard lives in `src/auth-guard/`: in production `PgSessionLookup` reads `auth.sessions`
  (read-only); otherwise `MockSessionLookup` is used (tokens `mock-token-user-a` / `mock-token-user-b`,
  refused in production). The choice is made in `auth-guard.module.ts`. Never take a user id from the URL or body. The `SELECT` grant on `auth.sessions` comes
  from Auth's migration.

## MVP domain constraints

- The catalog provider is **Cardex** (English cards only). Card IDs are opaque provider IDs (e.g. `swsh3-136`).
- Card finishes are `normal`, `holo` and `reverse` only (client decision; there is no `promo`, no `full-holo`).
- Binders are virtual many-to-many groupings and do not change quantities.
- Import/export is a Core module using **synchronous requests** (no worker, no queue): preview, then
  confirmed idempotent apply; merge only (never overwrite). The file format is still to be proven
  against an external app (see infra docs, RM-IMX-02). The only queue is `catalog-sync`
  (jobs `sync`, `verify`).
- History restore and push notifications are outside the MVP. Friends, profiles, trade offers and trade proposals are implemented
  (see above); **not implemented**: reading another account's binders or inventory (`GET /profiles/:id/binders`), any stock movement caused by an exchange (the physical-exchange
  confirmation exists: `completed`, see above). Prices exist only to estimate
  the collection (`GET /collection/valuation`): Core reads `catalog.card_prices` (TCGplayer `market`,
  USD, per finish, written by catalog-sync), never Cardex; no price tracking or history.
  Consult the architecture document before implementing new behavior.

## Development

- Use the existing NestJS, TypeScript and Prisma 7 conventions. PostgreSQL is
  the target database; do not introduce SQLite as a substitute.
- Configure local secrets through `.env` using `.env.example` as a template.
  Never commit credentials or expose them in logs. `DATABASE_URL` must point to
  a database provisioned separately.
- The Prisma client is generated into `src/generated/prisma/` and is not
  versioned. `npm run build`, `npm test` and `npm run test:e2e` generate it.
- Relevant checks are `npm run build`, `npm run lint`,
  `npm test -- --runInBand` and `npm run test:e2e -- --runInBand`. Unit and
  end-to-end tests mock Prisma. `npm run test:db` runs the inventory against a real
  PostgreSQL when `TEST_DATABASE_URL` is set (see README).
- Catalog verification goes through the BullMQ queue `catalog-sync`, job `verify`
  (`REDIS_URL`, required in production). Without it, outside production, a stub answers `absent`.
  Local cards (RM-CAT-12) are created only when catalog-sync answers `absent`.
- `GET /health/live` checks only process liveness, not database readiness.
  Session lookup reads `auth.sessions` in production (`PgSessionLookup`, needs Auth's sessions migration);
  the mock lookup is used outside production.

## Production data: NestJS Observe

This app's production telemetry - traces, errors, logs and metrics - goes to [NestJS Observe](https://observe.nestjs.com). Until `ObserveModule` is registered in `src/app.module.ts`, nothing is sent: `npx @nestjs/observe link` sets it up in one step - it installs `@nestjs/observe`, wires it into the app, and writes the key pair (`OBSERVE_APP_KEY`, `OBSERVE_APP_SECRET`) to `.env`.

When a task depends on how the app behaves in production - an error users hit, a slow endpoint, a failing job, whether a release made things worse - work from that data, not from the code alone:

- The Observe MCP server answers those questions directly: errors with their traces and logs, slow operations, jobs, and what a release changed (`find_regressions`, `diff_release`). It is included on the Pro plan and above. In Claude Code: `claude mcp add observe --transport http https://observe-api.nestjs.com/mcp`, and the client opens a browser to approve. Other clients: https://www.observe.nestjs.com/documentation/mcp
- Without it, the user can open the request or error in the Observe dashboard and click **Copy agent prompt**, which hands over that page's trace, stack and logs as text.
