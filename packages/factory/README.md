# @repo/factory

Local per-repo control plane: Hono HTTP/SSE server, SQLite store, pure DAG scheduler, procedures, and Cell supervisor.

## How it works

- `src/domain/`: pure scheduling, waiting-on, and stats logic.
- `src/db/`: Drizzle schema, client, and embedded SQLite migrations.
- `src/application/`: `core/` (context, errors, schema-agnostic procedure engine), `ports/`, `services/`, and `procedures/`.
- `src/adapters/`: `auth`, `eda` (outbox via `@repo/eda`), `memory`, `sqlite`, and `hono` routes/middlewares.
- `src/bootstrap/transport.ts`: composition root wiring core and transport.
- `src/app.ts`, `src/start.ts`, `src/embedded.ts`: chained Hono app, loopback `Bun.serve` daemon, and `:memory:` embedded mode.

## Exports

- `@repo/factory/start` -> `./src/start.ts`
- `@repo/factory/embedded` -> `./src/embedded.ts`
- Internal subpath alias: `#*` -> `./src/*`

## Boundaries

- Never imports `@repo/gemba-core/**`, `@repo/cell`, `@repo/forge`, `@repo/prompt`, or `@repo/runners`.
- `src/domain/` stays pure: no Hono, adapters, `rxjs`, `@repo/eda`, `drizzle-orm`, `bun:sqlite`, `node:*`, `@repo/os-kit/**`, `db`, or `application`.
- `src/application/` never imports Hono, adapters, `rxjs`, or `@repo/eda`.
- `src/application/core/procedure.ts` stays schema-library agnostic (no `zod`).

## Commands

- `bun run check-types`
- `bun run lint`
- `bun run test`
