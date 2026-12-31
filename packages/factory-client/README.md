# @repo/factory-client

Zero-Node-IO typed HTTP and SSE client for the Factory API.

## How it works

- `src/transport.ts`: transport abstraction over `fetch`.
- `src/cli-client.ts`: typed client for human CLI and dashboard callers.
- `src/cell-client.ts`: typed client for Cell runtime calls.
- `src/sse.ts`: SSE stream parsing helpers.
- `src/errors.ts`: client error types.

## Exports

- `@repo/factory-client/*` -> `./src/*.ts`

## Boundaries

- Zero Node/Bun I/O and transport-agnostic: `src/` never imports `node:*`, `bun`, `bun:*`, `@repo/factory/**`, `@repo/cell/**`, `@repo/os-kit/**`, or `@repo/forge/**`.
- Depends only on `@repo/contracts` and `zod`.

## Commands

- `bun run check-types`
- `bun run lint`
- `bun run test`
