---
title: Forge closeIssue idempotency and CLI pre-check
summary: gh/glab closeIssue ignores already-closed ForgeError via regex, skips beforePublish, and gc order close checks getIssue first
sources:
  - packages/forge/src/gh.ts
  - packages/forge/src/glab.ts
  - packages/forge/src/client.ts
  - packages/cell/src/adapters/forge/secret-guard.ts
  - apps/genba-core/src/cli/commands/orders.ts
  - apps/genba-core/src/cli/commands-registry.ts
paths:
  - packages/forge/src/**
  - packages/cell/src/adapters/forge/**
  - apps/genba-core/src/cli/commands/orders.ts
verifiedAt: a766064
---
# Forge closeIssue idempotency and CLI pre-check

See [issue-api-quirks](./20261229-104612-issue-api-quirks.md) and [decision](../../decisions/20261231-141500-genba-add-close-order-issue.md).

- `gh issue close <n>` and `glab issue close <n>` swallow `ForgeError` matching `/already\s+(?:been\s+)?closed/i`; other errors remain redacted and rethrown.
- `closeIssue` in `createForge` and `guardedForge` skips `beforePublish` and secret scanning (no user text body sent).
- `gc order close <#issue|issue> [--json]` calls `getIssue` first; when `state === 'closed'` it skips `closeIssue` and reports `alreadyClosed: true` in JSON or `already closed #<n>` in text.
