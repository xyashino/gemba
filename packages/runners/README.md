# @repo/runners

Headless and interactive AI CLI runner adapters, catalog, execution helpers, and child env allowlisting.

## How it works

- `src/runner.ts`, `src/runner.port.ts`, `src/catalog.ts`, `src/routing.ts`, `src/pricing.ts`: runner contract, catalog probes, routing, and pricing.
- `src/antigravity.ts`, `src/claude.ts`, `src/codex.ts`, `src/copilot.ts`, `src/cursor.ts`, `src/opencode.ts`: per-CLI runner adapters.
- `src/headless.ts`, `src/exec.ts`, `src/pane-exec.ts`, `src/json-lines.ts`, `src/child-env.ts`: execution modes, JSON-line parsing, and allowlisted child env construction.
- `src/herdr-core*.ts`: Herdr core RPC/protocol adapters.

## Exports

- `@repo/runners/*` -> `./src/*.ts`

## Boundaries

- Depends only on `@repo/os-kit` and `zod`.
- Never depends on `@repo/forge`, `@repo/line`, `@repo/prompt`, `@repo/factory`, or `@repo/sqlite-kit`.

## Commands

- `bun run check-types`
- `bun run lint`
- `bun run test`
