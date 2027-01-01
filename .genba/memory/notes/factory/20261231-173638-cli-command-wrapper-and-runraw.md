---
title: CLI command wrapper, Zod v4 flag derivation, and runRaw invariant
summary: src/cli/core/command.ts wraps parseArgs + Zod v4, validates before resolveContext, auto-strips --json, and renames CommandEntry.run to runRaw
sources:
  - apps/gemba-core/src/cli/core/command.ts
  - apps/gemba-core/src/cli/main.ts
  - apps/gemba-core/src/cli/commands-registry.ts
  - apps/gemba-core/src/cli/commands/projects.ts
  - apps/gemba-core/src/cli/commands/cells.ts
  - apps/gemba-core/src/__tests__/command-factory.test.ts
  - apps/gemba-core/src/__tests__/tunnel.test.ts
paths:
  - apps/gemba-core/src/cli/core/command.ts
  - apps/gemba-core/src/cli/main.ts
  - apps/gemba-core/src/cli/commands-registry.ts
  - apps/gemba-core/src/cli/commands/projects.ts
  - apps/gemba-core/src/cli/commands/cells.ts
verifiedAt: 55fe57e
---

# CLI command wrapper, Zod v4 flag derivation, and runRaw invariant

See [ADR 20261231-173126-gemba-add-cli-command-wrapper](../../decisions/20261231-173126-gemba-add-cli-command-wrapper.md).

- `apps/gemba-core/src/cli/core/command.ts` exposes `createCommandFactory` and presets `cliCommand`, `daemonCommand`, `projectCommand`, `repoCommand` on `node:util` `parseArgs` + Zod (zero new deps, no `process.*` calls).
- `CommandEntry.run` renamed to `runRaw`; migrated command objects use `.run(input, ctx)` for typed direct calls and `.runRaw(deps, rest)` for registry dispatch. Update any direct registry test callers from `entry.run` to `entry.runRaw`.
- Validation order: `parseAndValidate` runs before `resolveContext`. Invalid args/flags throw `CliArgumentError`, mapped to `EXIT.argument` with `USAGE` in `apps/gemba-core/src/cli/main.ts`, even when daemon is offline.
- `parseArgs` option types inspect Zod v4 `_zod.def` recursively across `optional`, `default`, `prefault`, `nullable`, `readonly`, `catch`, and `pipe` (`def.in`) so wrapped boolean flags get `{ type: 'boolean', default: false }`.
- `--json`: setting `json: true` registers `json: { type: 'boolean', default: false }` in `parseArgs` and deletes `rawValues.json` before validating `spec.flags` unless `flags.shape` declares `json`.
- Handler modes: with `format`, prints `JSON.stringify(result, null, 2)` on `--json` else `format(result)` and returns `EXIT.ok`; without `format`, streams via `ctx.deps.out`/`err` and returns numeric exit code or `EXIT.ok`.
- Integer validation pitfall: avoid `z.coerce.number()` for CLI args/flags (coerces `""` to `0`). Use `z.string().regex(/^\d+$/, ...).transform(Number).pipe(z.number().int()...)`.
- Migration status: `project add|ls|rm` and `cell ls|scale` migrated (keeping `runProject*`/`runCell*` exports as wrappers); remaining 41 commands stay on `defineCommand(...)` in `commands-registry.ts`.
