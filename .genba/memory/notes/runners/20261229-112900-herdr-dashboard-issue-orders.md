---
title: herdr genba-dashboard issue-backed inbox and order creation
summary: Inbox normalization drops invalid issueNumber entries, import uses #<n> --json, parent refs normalize digits to #<n>, and noticeUrl clears with notice
paths:
  - packages/herdr-genba-mod/src/modules/genba-dashboard/**
sources:
  - packages/herdr-genba-mod/src/modules/genba-dashboard/configuration/constraints.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/domain/format.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/integration/mappers.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/core/actions/new-order.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/core/actions/order-actions.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/inbox-view.ts
  - .genba/memory/decisions/20261229-112224-runners-update-dashboard-issue-orders.md
verifiedAt: 8bda2a4
---

# herdr `genba-dashboard` issue-backed inbox and order creation

Related: [modal input note](./20261227-214200-herdr-dashboard-modal-input.md), [PR preview note](./20261227-214804-herdr-dashboard-pr-preview.md).

- `normalizeInboxData` (`mappers.ts`) drops entries without a positive safe-integer `issueNumber` and string `state`; missing/empty `slug` falls back to `String(issueNumber)`.
- `parseCreatedOrder` (`mappers.ts`) accepts `slug`, positive safe-integer `issueNumber`, or both; returns `null` only when both are missing.
- `isImportableInboxIssue` (`format.ts`) treats both `ready` and `updated` as importable (`INBOX_STATE_ORDER`: `ready`, `updated`, `invalid`, `not_queued`, `known`). Inbox `Add`/`Sync` and `Import all` pass `#<issueNumber>` args with `--json` and format notices via `summarizeImport`.
- `validateOrderDraft` (`format.ts`) accepts `parent` as `#?<digits>` (normalized to `#<n>`) or `SLUG_RE` (lowercase kebab-case); invalid refs return a validation error before running `genba orders create`.
- Clear `store.state.noticeUrl = null` wherever `store.state.notice` is reset (`submitNewOrder`, `runCliAction`, `pullRepo`, `selectTarget`) so a previous created-issue link never stays attached to later notices.
- All clickable external links (`issueUrl`, `prUrl`, `noticeUrl`) pass `isSafeHttpUrl` before invoking `facade.openUrl`.
