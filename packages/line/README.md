# @repo/line

Pure blueprint schemas and shared conventions for lines, orders, manifests, branches, paths, and memory.

## How it works

- `src/line.ts`, `src/stations.ts`, `src/order.ts`, `src/manifest.ts`: YAML/Zod schemas for static blueprints and repo config.
- `src/branch.ts`, `src/cells.ts`, `src/claim-labels.ts`, `src/runtime-paths.ts`, `src/state-dir.ts`: naming, labels, and path conventions.
- `src/memory.ts`, `src/secrets.ts`, `src/timeline.ts`: memory helpers, secret checks, and timeline conventions.

## Exports

- `@repo/line/*` -> `./src/*.ts`

## Boundaries

- Pure domain package with zero runtime I/O: depends only on `@repo/contract-kit`, `@repo/contracts`, `yaml`, and `zod`.
- Never imports `@repo/os-kit`, `@repo/sqlite-kit`, `@repo/forge`, `@repo/runners`, `@repo/factory`, or `@repo/cell`.

## Commands

- `bun run check-types`
- `bun run lint`
- `bun run test`
