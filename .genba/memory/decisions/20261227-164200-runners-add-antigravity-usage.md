---
scope: runners
summary: Capture Antigravity session ID and transcript token usage
why: Interactive agy stations emit no JSON usage lines and warm sessions do not print exit banners
date: 2026-12-27
tags: [antigravity, telemetry, interactive, warm-retry]
sources:
  - packages/contracts/src/operator.contract.ts
  - apps/genba/src/operator/main.ts
  - packages/runners/src/antigravity.ts
  - packages/cell/src/runtime/station-operator.ts
---

- Extend all operator request verbs with optional `session` metadata (`id`, optional `appDataDir`).
- Attach `session` from `ANTIGRAVITY_CONVERSATION_ID` and `ANTIGRAVITY_APP_DATA_DIR` in `genba operator` CLI when non-empty.
- Extend `parseOutput` backward-compatibly with optional `ParseOutputContext` (`sessionId`, `appDataDir`, `sinceIso`).
- Resolve Antigravity `sessionId` in order: JSON log, `context.sessionId`, exit banner regex.
- Fall back to `<appDataDir>/brain/<sessionId>/.system_generated/logs/transcript.jsonl` when JSON usage is absent.
  - Sum `PLANNER_RESPONSE` token counts (`input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`).
  - Filter by `Date.parse(created_at) >= Date.parse(sinceIso)` when `sinceIso` is provided.
  - Reject session IDs failing `/^[A-Za-z0-9_-]+$/` and ignore missing files or malformed NDJSON lines.
- Capture latest `request.session` in `runAgent`, preserve it on `WarmSession`, and record `sinceIso` before start or warm send.
- Pass `{ sessionId, appDataDir, sinceIso }` to `catalog.parseOutput` for completed, warm-parked, warm-retried, and blocked jobs.
- Leave `costUsd` undefined when runner does not report it.
