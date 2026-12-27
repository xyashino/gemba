---
scope: genba
summary: Add orders inbox and create CLI commands
why: Let users inspect orders/*.md against daemon queue and scaffold valid order files from CLI
date: 2026-12-27
sources:
  - apps/genba/src/cli/commands/orders.ts
  - apps/genba/src/cli/commands-registry.ts
  - apps/genba/src/cli/services/orders-reader.ts
  - apps/genba/src/cli/fs.ts
tags: [cli, orders]
---

- Add `listLineNames` in `apps/genba/src/cli/fs.ts` and reuse it in `doctor-probes.ts` and `orders.ts`
- Export `listOrderFiles` from `orders-reader.ts` returning `[]` when `orders/` is missing or not a directory
- Add `runInbox` (`genba orders inbox [--json]`) inspecting `orders/*.md` against daemon queue
  - Never marks files `known` when daemon is stopped (`daemonRunning: false`)
  - Reports invalid frontmatter entries with `state: 'invalid'` without aborting
- Add `runCreate` (`genba orders create`) validating flags, deriving kebab-case slug, refusing overwrites, and writing YAML frontmatter via `yaml` `stringify`
  - Reads body from `--body` or `--body-stdin` via `readStdinOf` on `CliDeps`
  - Imports into daemon via `ensureDaemon` when `--import` is passed
- Document `orders inbox` and `orders create` in `USAGE` and add CLI tests
