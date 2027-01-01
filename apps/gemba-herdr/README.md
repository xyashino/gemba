# @repo/gemba-herdr

Standalone Herdr app mods and installer CLI for Gemba workspaces.

## How it works

- `src/modules/`: mod sources for `gemba-auto-rename`, `gemba-dashboard`, `sheet-side-gemba`, and `sheet-tabs-gemba`.
- `src/shared/`: shared domain logic, integration helpers, and types across mods.
- `mods/`: generated mod manifests and assets built by `scripts/build-mods.ts`.
- `src/cli/`: `install-mod` installer command invoked via `src/bin.ts`.

## Exports & entry points

- `@repo/gemba-herdr/mods` -> `./src/mods.ts`
- Bin: `gemba-herdr` -> `./src/bin.ts`

## Boundaries

- Never imports `@repo/gemba-core`, `@repo/factory`, or `@repo/cell`.
- Talks to Factory only through `@repo/factory-client` and uses OS primitives from `@repo/os-kit`.

## Commands

- `bun run build`
- `bun run check-types`
- `bun run lint`
- `bun run test`
- `bun run install-mod`
