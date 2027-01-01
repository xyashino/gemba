# @repo/forge

Unified git and GitHub/GitLab (`gh`/`glab`) client with configurable markers.

## How it works

- `src/git.ts`: git CLI operations.
- `src/gh.ts`, `src/glab.ts`: GitHub and GitLab adapters.
- `src/client.ts`: unified forge client factory (`createForge`) and provider routing.
- `src/detect.ts`, `src/remote-ops.ts`, `src/cli.ts`, `src/body.ts`, `src/types.ts`: provider detection, remote helpers, CLI runner, body formatting, and shared types.

## Exports

- `@repo/forge/*` -> `./src/*.ts`
- Internal subpath alias: `#*` -> `./src/*`

## Boundaries

- Depends only on `@repo/os-kit` and `zod`.
- Used by `@repo/cell`; `@repo/factory`, `@repo/line`, and `@repo/factory-client` never depend on `@repo/forge`.

## Commands

- `bun run check-types`
- `bun run lint`
- `bun run test`
