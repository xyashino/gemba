---
scope: gemba/cell
summary: Omit redundant Work Order and enrich Andon escalation context
why: Issue comments repeated Work Order and lacked station logs and fix suggestions
date: 2026-12-31
sources:
  - packages/cell/src/domain/pr-body.ts
  - packages/cell/src/runtime/station-deliver.ts
  - packages/cell/src/builtin/roles/builtin/mechanic/ROLE.md
tags: [andon, escalation, mechanic]
---

- Add `includeWorkOrder` flag (default `true`) to `EscalationFacts`
  - Pass `false` for comments on existing Work Order issues
  - Keep `true` for standalone Andon issues and WIP draft PRs
- Add `stations`, `agentRuns`, `failureLog`, and `lastReport` to `EscalationFacts`
  - Collect best-effort `gate.log`/`step.log` and deliver report in `runEscalation`
  - Scan raw log and report text via `outgoingFindings` before scrubbing/redacting
  - Collapse logs and reports with `shrink: 1` so header, failure, diagnosis, and resume survive limits
- Raise `Diagnosis` shrink priority and split `### Root cause` and `### Suggested fixes` when present
  - Preserve plain free-text diagnosis strings under `## Diagnosis`
- Update mechanic `ROLE.md` to require `### Root cause` and `### Suggested fixes` in `diagnosis.md`
