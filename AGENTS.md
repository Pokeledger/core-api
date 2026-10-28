# AGENTS.md

## Project context

PokeLedger is an Android application for managing Pokémon card collections.
This repository is the NestJS Core API, not the Auth service or a worker.
Read `docs/PokeLedger-Architecture-Backend.pdf` for the target architecture
and `README.md` for the current implementation and setup. The project-start
document in `docs/` describes course deliverables, not an API specification.
Do not treat planned features as already implemented.

## Architecture boundaries

- Auth and Core are separate NestJS deployments. Auth alone handles accounts,
  login, refresh tokens and the `auth` PostgreSQL schema. Core must not read
  or write `auth.*` and must not expose `/auth/*` endpoints.
- Core handles catalog, collection, goals and history. Workers for catalog
  synchronization and import/export are separate processes and are not
  publicly exposed over HTTP.
- The target is one PostgreSQL database with domain schemas (`auth`, `catalog`,
  `collection`, `goals`, `history`) and one Redis instance for BullMQ queues.
  Auth does not use Redis. Jobs use polling in the MVP.
- Models and migrations are owned by separate repositories or services.
  This repository's Prisma schema is currently empty. Do not create tables,
  run migrations, push a schema or introspect a shared database without first
  agreeing on ownership and the model-sharing mechanism.
- Core must eventually verify Auth access JWTs locally and use the UUID `sub`
  as the business user ID. Never add a cross-service SQL foreign key to
  `auth.users`. The JWT signing contract and guard are not yet defined; do not
  invent them or expose unprotected business endpoints as production-ready.

## MVP domain constraints

- Catalog card IDs are TCGdex IDs; catalog synchronization uses TCGdex in English.
- Card finishes are `normal`, `holofoil`, `reverse` and `promo`.
- Binders are virtual many-to-many groupings and do not change quantities.
- Import/export uses CSV columns `card_id,finish,quantity`; import consists of
  preview followed by confirmed apply. The planned queues are `catalog-sync`
  and `import-export`, with jobs `sync`, `preview`, `apply` and `export`.
- Prices, friends, history restore and push notifications are outside the MVP.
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
  end-to-end tests currently do not verify a real PostgreSQL connection.
- `GET /health/live` checks only process liveness, not database readiness.
  Redis, business modules and JWT protection are not yet implemented.

## Production data: NestJS Observe

This app's production telemetry - traces, errors, logs and metrics - goes to [NestJS Observe](https://observe.nestjs.com). Until `ObserveModule` is registered in `src/app.module.ts`, nothing is sent: `npx @nestjs/observe link` sets it up in one step - it installs `@nestjs/observe`, wires it into the app, and writes the key pair (`OBSERVE_APP_KEY`, `OBSERVE_APP_SECRET`) to `.env`.

When a task depends on how the app behaves in production - an error users hit, a slow endpoint, a failing job, whether a release made things worse - work from that data, not from the code alone:

- The Observe MCP server answers those questions directly: errors with their traces and logs, slow operations, jobs, and what a release changed (`find_regressions`, `diff_release`). It is included on the Pro plan and above. In Claude Code: `claude mcp add observe --transport http https://observe-api.nestjs.com/mcp`, and the client opens a browser to approve. Other clients: https://www.observe.nestjs.com/documentation/mcp
- Without it, the user can open the request or error in the Observe dashboard and click **Copy agent prompt**, which hands over that page's trace, stack and logs as text.
