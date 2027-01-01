# @repo/cell

Worker runtime that claims one Factory Job, executes stations inside an Order workspace, enforces ROLE.md guards, and reports outcomes.

## How it works

- `src/runtime/`: Cell loop (`loop.ts`), `main.ts` (`gc __cell`), worktree lifecycle, station runners, and guard validator.
- `src/adapters/`: exhaustive registry choosing `git-forge` (via `@repo/forge`) or local `dir` adapter, plus `operator-endpoint` loopback server.
- `src/builtin/`: built-in `ROLE.md` templates and registry.
- `src/domain/`: pure helpers for PR body/template, guidance, memory checks, CI parsing, quota, and outgoing payloads.

## Exports

- `@repo/cell/main` -> `./src/runtime/main.ts`
- `@repo/cell/loop` -> `./src/runtime/loop.ts`
- `@repo/cell/deps` -> `./src/runtime/deps.ts`
- `@repo/cell/*` -> `./src/*.ts`
- Internal subpath alias: `#*` -> `./src/*`

## Boundaries

- Never imports `@repo/factory/**`, `@repo/sqlite-kit/**`, or `@repo/gemba-core/**`.
- `src/domain/` stays pure: no adapters, runtimes, `node:fs`/`child_process`/`net`/`http`/`os`/`crypto`, or `bun` I/O.

## Commands

- `bun run check-types`
- `bun run lint`
- `bun run test`
