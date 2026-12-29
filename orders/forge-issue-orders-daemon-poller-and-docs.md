---
title: Add opt-in daemon issue poller and update skills and docs for issue orders
line: standard
type: feat
priority: high
depends_on: forge-issue-orders-core-and-cli
plan: forge-issue-orders
---

## Objective

Add an opt-in background issue poller in the `apps/genba` daemon host when `manifest.orders.pollIntervalSeconds > 0`, and update `create-order` skill, `genba doctor`, and repo docs to reflect GitHub/GitLab Issues as the order store.

## Context

- `packages/factory` must never depend on `@repo/forge` (enforced by Oxlint import boundaries in `packages/factory/oxlint.config.ts`).
- `apps/genba/src/cli/commands/daemon.ts` starts and hosts the Factory daemon process and already has access to `@repo/forge` and Factory's loopback API.
- `.nitpick/skills/create-order/SKILL.md` is the source of truth for the `create-order` skill (synced to `.agents/` and `.claude/` via `bun run nitpick:sync`).
- `README.md`, `docs/README.md`, and `.genba/memory/knowledge/order-lifecycle.md` document `orders/*.md`.

## Behaviour

1. Opt-in daemon issue poller (`apps/genba`):
   - When the daemon starts and `manifest.orders.pollIntervalSeconds > 0`, schedule a non-overlapping periodic poll inside the `apps/genba` daemon host (never inside `packages/factory`).
   - Each tick runs the same issue sync service used by `genba orders import`: fetches open `manifest.orders.label` issues via `@repo/forge`, resolves `#<n>` dependencies, imports new orders, updates edited `queued`/`blocked` orders, and auto-cancels `queued` orders whose issue was closed or unlabeled.
   - Poll failures (network, rate limit, transient `gh`/`glab` error) log a warning and retry on the next interval without crashing the daemon or stalling Cells.
   - Cleanly stops timer on daemon shutdown (`stop`, `SIGINT`, `SIGTERM`).
   - When `pollIntervalSeconds === 0` (default), no background forge polling runs.
2. Skills and docs:
   - Update `.nitpick/skills/create-order/SKILL.md` (and its templates under `.nitpick/skills/create-order/references/` if present) so it creates work orders as GitHub/GitLab Issues via `genba orders create` (with YAML frontmatter, `genba:order` label, and `#<n>` `depends_on`), and run `bun run nitpick:sync`.
   - Update `README.md` and `docs/README.md` to document issue-backed orders (`genba orders create`, `genba orders inbox`, `genba orders import`, `genba run #42`, and `orders` config options).

## Verify first

- Check `apps/genba/src/cli/commands/daemon.ts` (and any daemon runner module it invokes) for daemon lifecycle hooks and graceful shutdown handling.
- Check `.nitpick/skills/create-order/` directory contents before editing templates.

## Out of scope

- Dashboard UI changes in `packages/herdr-genba-mod` (next order).
- Changing `packages/factory` import boundaries.

## Done when

- Tests verify the daemon poller: disabled when `pollIntervalSeconds === 0`, runs non-overlapping ticks when `> 0`, recovers from forge errors without crashing, and stops cleanly on shutdown.
- `bun run nitpick:check`, `bun run test`, `bun run lint`, `bun run check-types`, and `bun run format:check` pass.
- One ADR entry added under `.genba/memory/decisions/`.
