---
title: Update Herdr Genba dashboard Inbox and Create Order UI for forge issues
line: standard
type: feat
priority: high
depends_on: forge-issue-orders-daemon-poller-and-docs
plan: forge-issue-orders
---

## Objective

Update `@repo/herdr-genba-mod` dashboard Inbox, Kanban cards, and Create Order modal to display and create GitHub/GitLab issue-backed orders with clickable `#<number>` links and issue sync states.

## Context

- `packages/herdr-genba-mod/src/modules/genba-dashboard/` contains the layered dashboard (`configuration`, `core`, `domain`, `integration`, `presentation`, `__tests__`).
- The dashboard invokes `genba orders inbox --json`, `genba orders import --json`, and `genba orders create --json` via CLI integration.
- After `forge-issue-orders-core-and-cli`, `workOrderSchema` includes nullable `issueNumber` and `issueUrl`, and `orders inbox` returns forge issues with `issueNumber`, `issueUrl`, `slug`, `title`, `line`, `priority`, `parentSlug`, and state (`ready`, `known`, `updated`, `invalid`).

## Behaviour

1. Domain & integration (`packages/herdr-genba-mod/src/modules/genba-dashboard/`):
   - Extend dashboard order and inbox types/parsers to include `issueNumber`, `issueUrl`, and the `updated` inbox state (replacing file-path assumptions like `orders/<slug>.md`).
   - Update Create Order integration call to handle the new `orders create --json` response (`issueNumber`, `issueUrl`, `slug`) without requiring a local file path.
2. Presentation:
   - Inbox panel: show `#<issueNumber>` badge/link (opening `issueUrl` when present), show `updated` state badge for edited `queued`/`blocked` issues, and allow importing all or selected issues by number.
   - Kanban cards / order detail: show `#<issueNumber>` link to `issueUrl` when present alongside PR link.
   - Create Order modal: update copy/labels from file-based wording to issue-based wording (e.g., "Create Issue Order", optional `depends_on` accepting `#<n>` or slug, optional `slug` override) and link to the created issue on success.
   - Rebuild mod bundle via `bun run turbo run build --filter=@repo/herdr-genba-mod`.

## Verify first

- Check `packages/herdr-genba-mod/src/modules/genba-dashboard/integration/` and `presentation/` for exact Inbox and Create Order component/file names and existing tests.

## Out of scope

- Changes to `@repo/forge`, `@repo/factory`, `@repo/cell`, or `apps/genba` CLI (completed in parent orders).

## Done when

- Dashboard unit tests cover issue-backed inbox items (`ready`, `known`, `updated`, `invalid`), `#<number>` links on cards/inbox, and issue creation flow.
- `bun run test`, `bun run lint`, `bun run check-types`, `bun run format:check`, and `bun run build` pass for `packages/herdr-genba-mod` (and `apps/genba` if affected).
- One ADR entry added under `.genba/memory/decisions/`.
