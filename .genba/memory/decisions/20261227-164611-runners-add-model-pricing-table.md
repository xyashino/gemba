---
scope: runners
summary: Add model pricing table to estimate runner costUsd from usage
why: Antigravity and other runners report token counts without costUsd; estimating cost in @repo/runners keeps factory pricing-agnostic.
date: 2026-12-27
sources:
  - packages/runners/src/pricing.ts
  - packages/runners/src/antigravity.ts
  - packages/runners/src/catalog.ts
  - packages/line/src/manifest.ts
  - packages/cell/src/runtime/station-operator.ts
tags: [runners, cost, pricing]
---

- Added `@repo/runners/pricing` with `DEFAULT_MODEL_PRICING` for `gemini-helium`, `gemini-4-hydrogen`, `gemini-4-neon`, and `gemini-4-carbon`.
- `estimateCostUsd` normalizes model names, matches longest prefix with overrides taking precedence, ignores non-finite or negative rates, and returns `undefined` for unknown models.
- Extended `ParseOutputContext` with optional `model` and `pricing`, and added `model` extraction from antigravity `PLANNER_RESPONSE` transcript entries.
- `antigravityRunner.parseOutput` estimates `costUsd` from transcript model or `context.model` when runner cost is absent; `catalog.parseOutput` applies the same fallback for other runners.
- Added optional strict `pricing` overrides to `repoManifestSchema` in `@repo/line/manifest`.
- Forwarded `agent.model` and `job.manifest.pricing` in `packages/cell/src/runtime/station-operator.ts`.
