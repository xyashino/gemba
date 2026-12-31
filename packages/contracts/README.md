# @repo/contracts

Unified Zod wire schemas shared by Factory, Cell, CLI, and clients.

## How it works

- `src/enums.ts`: shared domain enums.
- `src/*.contract.ts`: endpoint and event contracts for `events`, `factory`, `incidents`, `jobs`, `operator`, `orders`, and `projects`.
- Built on `@repo/contract-kit` and `zod`.

## Exports

- `@repo/contracts/*` -> `./src/*.ts`

## Boundaries

- Schema-only package; depends only on `@repo/contract-kit` and `zod`.

## Commands

- `bun run check-types`
- `bun run lint`
- `bun run test`
