# @repo/contract-kit

Shared Zod contract helpers, HTTP status constants, and typed reply builders.

## How it works

- `src/fields.ts`: reusable Zod field schemas.
- `src/http-status.ts`: HTTP status constants.
- `src/reply.ts`: typed reply schema/response helpers.
- `src/types.ts`: shared contract utility types.

## Exports

- `@repo/contract-kit/*` -> `./src/*.ts`

## Boundaries

- Client-safe only: `src/` never imports `node:*`, `bun:*`, `hono`, or `hono/*`.

## Commands

- `bun run check-types`
- `bun run lint`
- `bun run test`
