# @repo/gemba-core

Single compiled `gc` binary hosting human CLI, Factory daemon (`__daemon`), Cell worker (`__cell`), pane executor (`__exec`), and `gc operator` client.

## How it works

- `src/bin.ts`: lazy dynamic dispatch via `await import(...)` so `gc operator` stays light.
- `src/cli/`: command router (`commands-registry.ts`), commands, and read-only services talking to Factory over HTTP.
- `src/operator/`: zero-state loopback client (`gc operator <verb>`) and exit-code mapping.
- `src/standalone/`: `--once` embedded Factory wiring (`@repo/factory/embedded` + `@repo/cell`), rebase helper, and memory consolidation.
- `src/builtin/`: embedded line templates (`lines/`) and registry.
- `src/domain/`: project detection and exit codes.

## Entry points

- Bin: `gc` -> `./src/bin.ts` (compiles to `dist/gc`)
- Internal subpath alias: `#*` -> `./src/*`

## Boundaries

- Never imports `@repo/gemba-herdr` (stays headless).
- `src/domain/` never imports `cli`, `operator`, `standalone`, or `@repo/factory/**`.
- `src/operator/` never imports `@repo/cell/**` or `@repo/factory/**`.
- `src/cli/` never imports `@repo/factory/**` (HTTP API only).

## Commands

- `bun run build`
- `bun run check-types`
- `bun run lint`
- `bun run test`
- `bun run test:e2e`
