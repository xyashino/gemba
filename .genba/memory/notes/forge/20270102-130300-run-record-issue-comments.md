---
title: Compact PR bodies and run record issue comments
summary: Linked order PRs use compact body with Run footer; full record and scrubbed prompts post to issue comments
sources:
  - packages/cell/src/domain/description.ts
  - packages/cell/src/domain/pr-body-format.ts
  - packages/cell/src/domain/pr-body.ts
  - packages/cell/src/adapters/forge/forge.ts
  - packages/cell/src/runtime/station-operator.ts
  - packages/cell/src/runtime/station-deliver.ts
paths:
  - packages/cell/src/domain/description.ts
  - packages/cell/src/domain/pr-body-format.ts
  - packages/cell/src/domain/pr-body.ts
  - packages/cell/src/adapters/forge/forge.ts
  - packages/cell/src/runtime/station-operator.ts
  - packages/cell/src/runtime/station-deliver.ts
verifiedAt: eadc03f
---
# Compact PR bodies and run record issue comments

See [Forge Delivery and Safety](../../knowledge/forge-delivery-and-safety.md) and [decision](../../decisions/20270102-125900-gemba-move-run-record-to-issue-comments.md).

- `BODY_LIMITS` (`github: 65_536`, `gitlab: 131_000`) moved from `adapters/forge/forge.ts` to `domain/pr-body.ts` so PR publishing and issue comment chunking share one limit map.
- When `order.issueNumber` is set, `deliverySections` gets `compact: true`: omits `audit_output`, `work_order`, `builder_report`, `stations`, and `agent_runs`, and appends `runSummaryLine` (`Run: <n> step(s) | <duration> | $<cost>`, omitting missing duration/cost) via `withFooterLine`, which subtracts footer UTF-8 byte size from `fit(budget)`.
- `runRecordComments` builds linked-order issue comments with line name, optional PR link, `Stations` table, `Agent runs` table (session ID only + total cost/duration), collapsible `Builder report`, `Audit output`, and per-station prompts read from `.cell/<station>/prompt.md` (`PROMPT_FILE` exported from `station-operator.ts`).
- `collapsibleText` escapes `<details>`/`<summary>`/`<h1-6>`/`<!--` and demotes ATX headings outside fenced code blocks by `+3` levels (capped at `h6`) instead of backslash-escaping `#`.
- Oversized run records post `summaryBody.fit(limit)` first, then pack prompts into `## Genba run record (prompts)` follow-up comments via `packBlocks`; single oversized prompts are UTF-8 byte-budget binary-searched and suffixed with `_Truncated to fit the forge limit._`.
- `postRunRecordComments` runs after `publishPr` succeeds: scrubs text with `scrubLocalPaths` + `redactSecrets`, scans raw prompts and formatted comments with `outgoingFindings`, and converts secret findings or `commentIssue` errors into `comment warning` notes without failing or rolling back delivery.
