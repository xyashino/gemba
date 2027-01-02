---
scope: gemba
summary: Format PR agent runs as table with total cost and drop ADR path
why: PR descriptions had verbose step blocks without total cost and dumped non-clickable internal ADR paths
date: 2027-01-02
tags: [pr, formatting, cost]
---

- Replace multi-line step blocks in `agentRunsSection` (`packages/cell/src/domain/pr-body-format.ts`) with a Markdown table showing session ID only.
- Append a total cost and duration summary line below the agent runs table.
- Drop the raw internal file path from `decisionsOf` so decisions render as `**summary** - why`.
- Update `packages/cell/src/__tests__/pr-body.test.ts` assertions.
