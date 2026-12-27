---
title: Antigravity interactive session and transcript usage
summary: Interactive agy stations emit no JSON usage lines; session ID travels on operator calls and token totals fall back to transcript.jsonl
paths:
  - packages/contracts/src/operator.contract.ts
  - apps/genba/src/operator/main.ts
  - packages/runners/src/antigravity.ts
  - packages/runners/src/catalog.ts
  - packages/runners/src/runner.ts
  - packages/runners/src/runner.port.ts
  - packages/cell/src/runtime/context.ts
  - packages/cell/src/runtime/station-operator.ts
sources:
  - packages/contracts/src/operator.contract.ts
  - apps/genba/src/operator/main.ts
  - packages/runners/src/antigravity.ts
  - packages/runners/src/catalog.ts
  - packages/runners/src/runner.ts
  - packages/runners/src/runner.port.ts
  - packages/cell/src/runtime/context.ts
  - packages/cell/src/runtime/station-operator.ts
  - packages/runners/src/__tests__/runners.test.ts
  - packages/cell/src/__tests__/warm-retry.test.ts
  - .genba/memory/decisions/20261227-164200-runners-add-antigravity-usage.md
verifiedAt: 78415ee
---

# Antigravity interactive session and transcript usage

Interactive `herdr-core` `agy` stations run TUI mode without `--output-format json`, and warm-parked sessions do not print the `agy --conversation=<id>` exit banner before `parseOutput` runs.

- `agy` exports `ANTIGRAVITY_CONVERSATION_ID` and `ANTIGRAVITY_APP_DATA_DIR` (default `~/.gemini/antigravity-cli`) into agent shells.
- `genba operator <verb>` attaches optional `session: { id, appDataDir? }` (accepted on all `operatorRequestSchema` verbs: `done`, `verdict`, `block`, `incident`, `context`, `read`) when `ANTIGRAVITY_CONVERSATION_ID` is non-empty.
- `station-operator.ts` records the latest `request.session` in `runAgent`, preserves it on `WarmSession.session` across warm retries, records `sinceIso` before `start()` / warm `send()`, and passes `{ sessionId, appDataDir, sinceIso }` to `catalog.parseOutput(runner, log, context)` for completed, warm-parked, warm-retried, and blocked jobs.
- `antigravity.ts` resolves `sessionId` in order: JSON log -> `context.sessionId` -> `CONVERSATION_RE` exit banner.
- When JSON `usage` is absent and `sessionId` matches `/^[A-Za-z0-9_-]+$/`, it reads `<appDataDir>/brain/<sessionId>/.system_generated/logs/transcript.jsonl`, summing `input_tokens`, `output_tokens`, `cache_read_tokens`, and `cache_write_tokens` across valid `PLANNER_RESPONSE` NDJSON lines.
- When `sinceIso` is provided, only entries with `Date.parse(created_at) >= Date.parse(sinceIso)` count (inclusive) so warm retries do not double-count earlier jobs.
- Missing files, unreadable paths, traversal IDs, and malformed JSON lines return `undefined` without throwing. Existing JSON `usage` is never overwritten.
- `costUsd` stays `undefined` when not reported by the runner (no hardcoded pricing table).
