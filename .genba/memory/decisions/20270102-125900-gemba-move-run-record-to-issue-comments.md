---
scope: gemba/cell
summary: Move full run record and prompts to order issue comments
why: Keep delivered PR descriptions compact while preserving full auditability on linked order issues
date: 2027-01-02
sources:
  - packages/cell/src/domain/description.ts
  - packages/cell/src/domain/pr-body-format.ts
  - packages/cell/src/domain/pr-body.ts
  - packages/cell/src/adapters/forge/forge.ts
  - packages/cell/src/runtime/station-operator.ts
  - packages/cell/src/runtime/station-deliver.ts
tags: [forge, delivery, pr-body]
---

- Linked order PR bodies omit verbose work order, stations, agent runs, report, and audit blocks and show a single `Run:` footer line.
- Full execution record (line name, stations, agent runs, collapsible rendered prompts, builder report, audit output) posts as order issue comments.
- Collapsible prompt/report headings are demoted outside code fences instead of backslash-escaped, and HTML details/summary/comment tags are escaped.
- Prompts and comments pass `scrubLocalPaths`, `redactSecrets`, and `outgoingFindings`; secrets skip comment posting with a warning instead of failing delivery.
- Oversized run records split summary/tables/reports from per-station prompt comments and truncate huge prompts to stay within `BODY_LIMITS`.
- Orphan PRs keep the existing full PR body and `upsertAndonIssue` escalation path.
