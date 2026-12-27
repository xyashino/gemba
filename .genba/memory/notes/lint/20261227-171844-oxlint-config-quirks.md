---
title: Oxlint config and plugin quirks
summary: Absolute jsPlugins path, override replacement for no-restricted-imports, rule prefixes, and turbo env cache
sources:
  - packages/oxlint-config/base.ts
  - packages/oxlint-config/plugins/repo.ts
  - packages/factory/oxlint.config.ts
  - packages/cell/oxlint.config.ts
  - packages/factory/src/adapters/hono/types.ts
  - packages/line/src/timeline.ts
paths:
  - packages/oxlint-config/**
  - "**/oxlint.config.ts"
verifiedAt: c194d95
---

- `jsPlugins` resolves `plugins/repo.ts` via `fileURLToPath(new URL('./plugins/repo.ts', import.meta.url))` so consumers in any workspace package load it reliably.
- `overrides` replace `no-restricted-imports` config instead of merging `patterns`; nested overrides in `packages/factory/oxlint.config.ts` and `packages/cell/oxlint.config.ts` must repeat outer wall patterns.
- Inline suppressions use `oxlint-disable-next-line`: TS rules use `typescript/` prefix (e.g. `typescript/no-explicit-any`), core ESLint rules stay unprefixed (`no-control-regex`).
- `repo/no-undeclared-env-vars` caches parsed `turbo.json` per path, reads `globalEnv`, `globalPassThroughEnv`, `tasks` and legacy `pipeline` env arrays, always allows `NODE_ENV`, ignores dynamic computed keys, and accepts `{ allow: string[] }`.
- Related: [Architecture and Tooling](../../knowledge/architecture.md).
