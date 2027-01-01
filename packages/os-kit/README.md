# @repo/os-kit

OS primitives and ports for filesystem, locks, PID files, process spawning, clocks, and Herdr workspaces.

## How it works

- `src/ports/`: `clock.port.ts`, `fs.port.ts`, `process.port.ts`, `workspace.port.ts`.
- `src/fs/`: `lock.ts`, `node-fs.ts`, `pid-file.ts`, `private-dir.ts`, `write-text.ts`.
- `src/process/`: `self.ts`, `spawn.ts`, `system-clock.ts`.
- `src/herdr-workspaces.ts`: Herdr workspace discovery/control helpers.

## Exports

- `@repo/os-kit/*` -> `./src/*.ts`
- Internal subpath alias: `#*` -> `./src/*`

## Boundaries

- Layer 0 OS kit: depends only on `zod` and Node/Bun built-ins.

## Commands

- `bun run check-types`
- `bun run lint`
- `bun run test`
