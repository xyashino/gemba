# @repo/sqlite-kit

Shared `bun:sqlite` and Drizzle helpers for database setup, columns, migrations, and immediate transactions.

## How it works

- `src/create-db.ts`: opens and configures a `bun:sqlite` + Drizzle database instance.
- `src/columns.ts`: shared Drizzle column helpers.
- `src/embedded-migrations.ts`: runs embedded SQL migrations.
- `src/immediate-tx.ts`: runs `BEGIN IMMEDIATE` transactions.

## Exports

- `@repo/sqlite-kit/*` -> `./src/*.ts`

## Boundaries

- Layer 0 storage kit: depends only on `drizzle-orm` and Bun built-ins.
- Used by `@repo/factory`; `@repo/cell` and `@repo/line` never import it.

## Commands

- `bun run check-types`
- `bun run lint`
- `bun run test`
