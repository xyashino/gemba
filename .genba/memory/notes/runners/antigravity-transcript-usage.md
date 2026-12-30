---
title: Antigravity interactive session and transcript usage
summary: Interactive agy stations emit no JSON usage lines; session ID travels on operator calls and token totals fall back to transcript.jsonl
paths:
  - packages/contracts/src/operator.contract.ts
  - apps/genba-core/src/operator/main.ts
  - packages/runners/src/antigravity.ts
  - packages/runners/src/catalog.ts
  - packages/runners/src/runner.ts
  - packages/runners/src/runner.port.ts
  - packages/cell/src/runtime/context.ts
  - packages/cell/src/runtime/station-operator.ts
sources:
  - packages/contracts/src/operator.contract.ts
  - apps/genba-core/src/operator/main.ts
  - packages/runners/src/antigravity.ts
  - packages/runners/src/catalog.ts
  - packages/runners/src/pricing.ts
  - packages/runners/src/runner.ts
  - packages/runners/src/runner.port.ts
  - packages/cell/src/runtime/context.ts
  - packages/cell/src/runtime/station-operator.ts
  - packages/line/src/manifest.ts
  - packages/runners/src/__tests__/pricing.test.ts
  - packages/runners/src/__tests__/runners.test.ts
  - packages/cell/src/__tests__/warm-retry.test.ts
  - .genba/memory/decisions/20261227-164200-runners-add-antigravity-usage.md
  - .genba/memory/decisions/20261227-164611-runners-add-model-pricing-table.md
verifiedAt: 87e92de
---

# Antigravity interactive session and transcript usage

Interactive `herdr-core` `agy` stations run TUI mode without `--output-format json`, and warm-parked sessions do not print the `agy --conversation=<id>` exit banner before `parseOutput` runs.

- `agy` exports `ANTIGRAVITY_CONVERSATION_ID` and `ANTIGRAVITY_APP_DATA_DIR` (default `~/.gemini/antigravity-cli`) into agent shells.
- `genba operator <verb>` attaches optional `session: { id, appDataDir? }` (accepted on all `operatorRequestSchema` verbs: `done`, `verdict`, `block`, `incident`, `context`, `read`) when `ANTIGRAVITY_CONVERSATION_ID` is non-empty.
- `station-operator.ts` records the latest `request.session` in `runAgent`, preserves it on `WarmSession.session` across warm retries, records `sinceIso` before `start()` / warm `send()`, and passes `{ sessionId, appDataDir, sinceIso, model, pricing }` (omitting undefined fields) to `catalog.parseOutput(runner, log, context)` for completed, warm-parked, warm-retried, and blocked jobs.
- `antigravity.ts` resolves `sessionId` in order: JSON log -> `context.sessionId` -> `CONVERSATION_RE` exit banner.
- When JSON `usage` is absent and `sessionId` matches `/^[A-Za-z0-9_-]+$/`, it reads `<appDataDir>/brain/<sessionId>/.system_generated/logs/transcript.jsonl`, summing `input_tokens`, `output_tokens`, `cache_read_tokens`, and `cache_write_tokens` across valid `PLANNER_RESPONSE` NDJSON lines and capturing the latest `model` string when present.
- When `sinceIso` is provided, only entries with `Date.parse(created_at) >= Date.parse(sinceIso)` count (inclusive) so warm retries do not double-count earlier jobs.
- Missing files, unreadable paths, traversal IDs, and malformed JSON lines return `undefined` without throwing. Existing JSON `usage` and explicit `costUsd` are never overwritten.
- When `report.costUsd === undefined` and `report.usage !== undefined`, `antigravity.ts` calls `estimateCostUsd(transcriptModel ?? context?.model, report.usage, context?.pricing)` from `@repo/runners/pricing` (longest-prefix match over `DEFAULT_MODEL_PRICING` plus manifest `pricing` overrides; unknown models return `undefined`).
- `antigravityRunner` sets `estimatesCost: true` so `catalog.parseOutput` skips its `context.model` fallback. Pitfall: without `estimatesCost`, an unknown model reported in the transcript would be mispriced using `context.model`.
