---
title: Replace orders/*.md with GitHub/GitLab Issues in core, CLI, and Cell
line: standard
type: feat
priority: high
depends_on: forge-issue-order-apis
plan: forge-issue-orders
---

## Objective

Switch Genba work order storage from `orders/*.md` files to GitHub/GitLab Issues across `@repo/line`, `@repo/contracts`, `@repo/factory`, `@repo/cell`, and `apps/genba`, including issue slug/frontmatter parsing, editable queued/blocked sync, auto-cancel on closed/unlabeled issues, `Closes #<n>` PR linking, and issue status labels/comments.

## Context

- `packages/line/src/order.ts` parses order markdown frontmatter (`title`, `line`, `type`, `priority`, `depends_on`, `parent`, `plan`, `status`) and resolves the order DAG.
- `packages/line/src/manifest.ts` defines `.genba/config.json` schema.
- `packages/contracts/src/orders.contract.ts` defines `workOrderSchema` and `importOrdersContract`.
- `packages/factory/src/db/schema.ts` defines the `orders` table (latest migration `0006_events_outbox.sql`). `packages/factory` never depends on `@repo/forge`.
- `packages/cell/src/runtime/station-deliver.ts` currently deletes tracked `orders/<slug>.md` on delivery and escalates to a separate `genba:andon` issue.
- `apps/genba/src/cli/commands/orders.ts` implements `orders inbox`, `orders import`, `orders create`, and `run`.

## Behaviour

1. Manifest config (`packages/line/src/manifest.ts`):
   - Add optional `orders` config block with defaults:
     - `label`: string, default `'genba:order'`
     - `syncStatusLabels`: boolean, default `true`
     - `pollIntervalSeconds`: number (non-negative int), default `0` (consumed by daemon poller order)
2. Issue order parsing (`packages/line/src/order.ts`):
   - Add helper to build a `ParsedOrder` from a forge issue `{ number, url, title, body }`:
     - Parse YAML frontmatter from issue body using existing frontmatter schema plus optional `slug` field.
     - Default slug: `<number>-<slugified-title>` (valid against `slugSchema`, trimmed to max length); frontmatter `slug` overrides it.
     - `title`: frontmatter `title` else issue title else slug.
     - `depends_on` / `parent`: accept either `#<number>` (resolved to that issue's slug within the imported batch or known orders) or an explicit `<slug>`.
3. Contracts & Factory DB (`packages/contracts`, `packages/factory`):
   - Add migration `0007_order_issue_ref.sql`: nullable `issue_number` (integer) and `issue_url` (text) columns on `orders`, exposed as `issueNumber` and `issueUrl` on `workOrderSchema` and `importOrdersContract`.
   - Extend `importOrdersContract` / import procedure to support issue sync semantics:
     - If an existing order is `queued` or `blocked` and its incoming title/body/line/type/priority/parentSlug/planId changed, update it and report `updated` count.
     - If an existing order is `running`, `delivered`, `merged`, `closed`, or `cancelled`, ignore incoming edits (skip).
     - Support cancelling `queued` orders whose issue was closed or unlabeled (via optional `cancelIssueNumbers` / `activeIssueNumbers` sync input), reusing existing cascade-cancel of queued descendants; never cancel `running` or `delivered` orders.
4. Cell delivery & escalation (`packages/cell`):
   - Remove tracked `orders/<slug>.md` deletion commit in `station-deliver.ts`.
   - When an order has `issueNumber`, include `Closes #<issueNumber>` in the delivered PR/MR body.
   - When `manifest.orders.syncStatusLabels` is true and `issueNumber` is set:
     - On job claim/start (or first station): add `genba:running`, remove `genba:blocked`.
     - On deliver: add `genba:delivered`, remove `genba:running` and `genba:blocked`.
     - On escalate/block: add `genba:blocked`, remove `genba:running`.
     - Label failures log warnings and never fail station execution or delivery.
   - On escalate/block when `issueNumber` is set: post the diagnosis/handoff comment directly on the order's issue via `commentIssue` (scrubbing paths and redacting secrets) instead of creating a separate `genba:andon` issue. Keep existing `genba:andon` fallback only when `issueNumber` is null (e.g. ad-hoc `--once` local file).
5. CLI (`apps/genba`):
   - `genba orders inbox [--json]`: fetch open issues with `manifest.orders.label` via `@repo/forge`, parse frontmatter, and report state (`ready`, `known`, `updated`, `invalid`) with `issueNumber`, `issueUrl`, `slug`, `title`, `line`, `priority`, `parentSlug`.
   - `genba orders import [<issue-number>...] [--json]`: fetch matching open issues (all labeled issues or specified numbers), resolve `#<n>` `depends_on`, post to Factory (including updates for `queued`/`blocked` and auto-cancel for `queued` orders whose issues are no longer open+labeled).
   - `genba orders create`: create a forge Issue with `manifest.orders.label` and YAML frontmatter body (instead of writing `orders/<slug>.md`), optionally importing immediately; return `issueNumber` and `issueUrl`.
   - `genba run <target> [--once]`: accept `#<n>` or `<n>` (fetches issue via `@repo/forge` and runs it), and keep local `.md` file path support only for ad-hoc `--once` runs.

## Verify first

- Check `packages/factory/src/application/procedures/orders/` and `packages/factory/src/db/` for exact migration registration and import procedure structure.
- Check `packages/cell/src/runtime/station-deliver.ts`, `packages/cell/src/runtime/loop.ts`, and `packages/cell/src/runtime/escalate.ts` (or equivalent) to confirm where `job.order` fields flow from Factory to Cell.
- Check `apps/genba/src/cli/services/orders-reader.ts` and `apps/genba/src/cli/commands/orders.ts` for all callers of `orders/*.md`.

## Out of scope

- Background daemon auto-polling timer (next order).
- Updating `.nitpick/skills/create-order/` and repo docs (next order).
- Dashboard Inbox / Create Order modal UI in `packages/herdr-genba-mod` (final order).

## Done when

- Unit and integration tests cover issue slug/frontmatter/`#N` dependency parsing, DB migration and queued/blocked update + closed/unlabeled auto-cancel, Cell `Closes #N` + status labels + issue escalation comment, and CLI `orders inbox/import/create` + `run #N`.
- `bun run test`, `bun run lint`, `bun run check-types`, and `bun run format:check` pass across all touched packages.
- One ADR entry added under `.genba/memory/decisions/`.
