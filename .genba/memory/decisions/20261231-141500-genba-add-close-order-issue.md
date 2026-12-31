---
scope: genba
summary: Add closeIssue API, gc order close, and dashboard close button
why: Allow users to close open awaiting order issues directly from CLI or Herdr dashboard without deleting them
date: 2026-12-31
tags: [forge, cli, herdr, dashboard]
---

- Added `closeIssue(cwd, issueNumber)` to `ForgeClient`, `ForgePort`, `createForge`, `createForgeRouter`, and `guardedForge`.
  - Implemented via `gh issue close <number>` and `glab issue close <number>`, ignoring already-closed errors cleanly.
- Added `gc order close <issue> [--json]` in `apps/genba-core` accepting `#42` or `42` and returning structured JSON or a concise line.
  - Checks `getIssue` first so already-closed issues return cleanly without calling `closeIssue`.
- Added two-click `Close issue` / `Confirm close?` danger `confirmButton` to Herdr `genba-dashboard` Awaiting cards and inbox detail panel.
  - Calls `['order', 'close', '#<n>', '--json']` via `facade.act`, formats notice via `formatCloseIssueNotice`, and clears `selectedInboxIssue` via `onSuccess`.
  - Fixed `confirmButton` to stop click propagation so card buttons do not toggle card selection.
  - Kept detail panel `Close` dismissal button separate from forge issue closure.
