---
scope: runners/herdr-genba-mod
summary: Update dashboard Inbox, cards, and Create Order modal for forge issues
why: Align herdr dashboard with issue-backed orders and updated inbox state
date: 2026-12-29
sources:
  - packages/herdr-genba-mod/src/modules/genba-dashboard/domain/models.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/integration/mappers.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/inbox-view.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/queue-view.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/new-order-modal.ts
tags: [dashboard, forge, issues, herdr]
---

- Replaced `InboxFile` and `selectedInboxPath` with `InboxIssue` and `selectedInboxIssue` across dashboard domain, store, facade, and refresh pruning.
- Extended `OrderItem` with `issueNumber`/`issueUrl`, added `updated` inbox state ordering and `aizome` badge tone, and added `parseInbox`/`parseCreatedOrder`.
- Updated `Inbox` to show clickable `#<issueNumber>` links, `Add`/`Sync` actions for `ready`/`updated` issues, and `Import all` using `#<n>` args with `--json`.
- Updated Kanban cards, order details, and history rows to render clickable `#<issueNumber>` links alongside PR links.
- Updated Create Order modal to "Create Issue Order" with optional slug override, typed/quick-select `depends_on` (`#<n>` or slug), and clickable created-issue notice link.
- Updated and expanded dashboard unit tests for issue-backed inbox states, created order parsing, parent ref validation, and selection pruning.
