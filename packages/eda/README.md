# @repo/eda

Minimal RxJS event-driven bus with per-subscriber error isolation.

## How it works

- `src/eda.ts`: creates an event bus backed by RxJS so subscriber failures do not break event dispatch to other listeners.

## Exports

- `@repo/eda/*` -> `./src/*.ts`

## Boundaries

- Runtime-agnostic: `src/` never imports `node:*`, `bun:*`, `hono`, `hono/*`, `react`, or `react-dom`.
- Depends only on `rxjs`.

## Commands

- `bun run check-types`
- `bun run lint`
- `bun run test`
