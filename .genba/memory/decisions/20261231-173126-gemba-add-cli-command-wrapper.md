---
scope: gemba/cli
summary: Add procedure-style CLI command wrapper and migrate projects and cells
why: Remove repeated parseArgs, context setup, validation, and json boilerplate while keeping strict unknown-flag errors and CliDeps DI
date: 2026-12-31
sources:
  - apps/gemba-core/src/cli/core/command.ts
  - apps/gemba-core/src/cli/commands/projects.ts
  - apps/gemba-core/src/cli/commands/cells.ts
  - apps/gemba-core/src/cli/commands-registry.ts
  - apps/gemba-core/src/cli/main.ts
tags: [cli, refactor, zod]
---

- Added `src/cli/core/command.ts` on `node:util` `parseArgs` and Zod with zero new deps.
  - Exported `CliArgumentError`, `CommandEntry`, `createCommandFactory`, `cliCommand`, `daemonCommand`, `projectCommand`, and `repoCommand`.
  - Validated positional args and flags before `resolveContext` runs so invalid input fails with `EXIT.argument` even when daemon is offline.
  - Derived `parseArgs` boolean/string option types from Zod v4 schemas and registered `--json` automatically when `json: true`.
  - Supported formatted (`format` + `--json`) and streaming (no `format`, return exit code or void) handler modes.
- Mapped `CliArgumentError` to `EXIT.argument` in `src/cli/main.ts` and switched `matched.entry.run` to `matched.entry.runRaw`.
- Migrated `project add|ls|rm` and `cell ls|scale` to `daemonCommand` while preserving existing `runProject*` and `runCell*` exports for direct callers.
- Registered the 5 migrated command objects in `commands-registry.ts` alongside unmigrated `defineCommand` entries.
- Added unit tests in `apps/gemba-core/src/__tests__/command-factory.test.ts` covering parsing, json/streaming modes, validation order, presets, and `runCli` rejection.
