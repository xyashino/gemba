---
title: Order Lifecycle and Factory
summary: Parent gating, cascade cancel, incident rerun feedback, retries, PR outcome sync, CI checks, rebase, and stats
paths:
  - packages/factory/**
  - packages/contracts/**
  - packages/cell/src/domain/ci.ts
  - apps/genba/src/cli/commands/sync.ts
  - apps/genba/src/cli/commands/checks.ts
  - apps/genba/src/cli/commands/stats.ts
  - apps/genba/src/standalone/rebase.ts
sources:
  - packages/contracts/src/enums.ts
  - packages/contracts/src/factory.contract.ts
  - packages/contracts/src/orders.contract.ts
  - packages/line/src/branch.ts
  - packages/line/src/order.ts
  - packages/factory/src/domain/schedule.ts
  - packages/factory/src/domain/stats.ts
  - packages/factory/src/application/procedures/cells/claim-job.procedure.ts
  - packages/factory/src/application/services/orders/cancel-queued-descendants.ts
  - packages/factory/src/domain/waiting-on.ts
  - packages/factory/src/application/procedures/incidents/resolve-incident.procedure.ts
  - packages/forge/src/gh.ts
  - apps/genba/src/cli/commands/sync.ts
  - apps/genba/src/cli/commands/checks.ts
  - apps/genba/src/cli/commands/stats.ts
  - apps/genba/src/standalone/rebase.ts
  - .genba/memory/decisions/20261129-215618-genba-add-cascade-cancel-wait-reason.md
  - .genba/memory/decisions/20261130-012934-genba-add-sync-command.md
  - .genba/memory/decisions/20261130-101341-genba-fix-incident-resolve-feedback.md
  - .genba/memory/decisions/20261130-101820-genba-add-checks-command.md
  - .genba/memory/decisions/20261218-232530-genba-add-rebase-command.md
  - .genba/memory/decisions/20261219-231238-genba-add-conventional-order-branches.md
  - .genba/memory/decisions/20261220-112216-genba-add-stats-cli-command.md
  - .genba/memory/decisions/20261220-114301-genba-fix-stacked-pr-sync.md
  - .genba/memory/decisions/20261220-132127-genba-add-inspection-flaky-retries.md
  - .genba/memory/decisions/20261220-143700-genba-add-rebase-pr-label.md
  - .genba/memory/decisions/20261220-213800-genba-add-factory-events-outbox.md
  - .genba/memory/decisions/20261220-220459-runners-add-herdr-core-adapter.md
  - .genba/memory/decisions/20261221-190800-runners-remove-legacy-herdr.md
  - .genba/memory/decisions/20261221-185327-genba-simplify-herdr-config.md
  - .genba/memory/decisions/20261221-213500-genba-require-herdr-core.md
  - packages/factory/src/db/schema.ts
  - packages/factory/src/adapters/eda/event-bus.adapter.ts
  - packages/factory/src/adapters/hono/routes/events.route.ts
  - packages/factory/src/application/procedures/cells/record-cell-event.procedure.ts
  - .genba/memory/decisions/20261221-215008-genba-add-herdr-events-bridge.md
  - .genba/memory/decisions/20261227-164200-runners-add-antigravity-usage.md
  - packages/contracts/src/events.contract.ts
  - packages/factory/src/application/ports/store.port.ts
  - packages/factory/src/adapters/turso/store.ts
  - packages/factory/src/adapters/turso/push.ts
  - packages/factory/src/bootstrap/transport.ts
  - packages/factory/src/db/migrations/0009_multi_vps_targeting.sql
  - packages/factory/src/application/procedures/factory/snapshot.procedure.ts
  - apps/genba/src/cli/services/issue-orders-sync.ts
  - apps/genba/src/cli/services/issue-poller.ts
  - apps/genba/src/cli/services/orders-publish.ts
  - apps/genba/src/standalone/store-push.ts
  - .genba/memory/decisions/20261227-164611-runners-add-model-pricing-table.md
  - .genba/memory/decisions/20261229-105500-genba-replace-file-orders-with-issues.md
  - .genba/memory/decisions/20261229-111247-genba-add-daemon-issue-poller.md
  - .genba/memory/decisions/20261229-170037-contracts-add-snapshot-and-factory-client.md
  - .genba/memory/decisions/20261229-174500-genba-clean-cli-and-persist-runs.md
  - .genba/memory/decisions/20261229-183946-genba-add-orders-publish-command.md
  - .genba/memory/decisions/20261229-190800-genba-add-pluggable-turso-store-port.md
verifiedAt: 3905337
---
# Order Lifecycle and Factory

See [Index](./index.md), [Lines, Roles, and Cell Runtime](./lines-and-roles.md), and [Forge Delivery and Safety](./forge-delivery-and-safety.md).

## Parent and Child Orders

- Optional `type` (`ORDER_TYPES`: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`) persists as nullable `orders.type` (migration `0005_order_type`). `orderBranchOf(slug, type?)` returns `<type>/<slug>` when set and `genba/<slug>` when omitted or `null`.
- Child is claimable only when parent is `delivered` or `merged` (`isParentReady` in `packages/factory/src/domain/schedule.ts`). Child of `closed` parent stays `queued` and is never claimed.
- Child stacks on parent branch resolved via `parentBranchOf` using `parent.type` (`<type>/<parent-slug>` or `genba/<parent-slug>`) until parent merges (falling back to `baseBranch` if merged parent branch was deleted).
- `order cancel` and `incident resolve ... cancel` cancel queued descendants at any depth (`cancel-queued-descendants.ts`). Children of a `blocked` parent stay queued.
- List and get responses derive `waitingOn: { slug, status } | null` (`waiting-on.ts`).

## Retries & Incident Resolution Feedback

- Failed station loops back to `onFail.retry` up to `onFail.max` attempts (default without `onFail`: 2 for operator, 1 for inspection). Retries keep the same model.
- Exhausted retries trigger one Mechanic triage run per order, then supervisor; `blocked` and `env_error` skip Mechanic.
- Resolutions: `retry_step`, `restart_from_step`, `restart_from_scratch`, `escalate`, `cancel`.
- First rerun station gets written diagnosis, else incident diagnosis, else incident summary (`resolve-incident.procedure.ts`). Summary fallback is not persisted as diagnosis; written diagnosis passes through `redactSecrets`.

## After Delivery (`genba sync`, `genba checks`, `genba rebase`)

- `genba pr sync` calls `forge.getPrInfo` (not `getPrStatus`) for `delivered` PRs and posts results to `POST /orders/sync-prs` (`delivered` -> `merged` or `closed`); Factory never calls the forge.
- PRs with `state === 'merged'` and `info.baseBranch !== manifest.git.baseBranch` stay `delivered`, are omitted from `POST /orders/sync-prs`, and report in `SyncReport.stacked` (`{ slug, baseBranch }[]` in JSON; `<slug>: merged into <target> (not <base>)` in text).
- Failed forge lookup aborts `pr sync` before posting; endpoint skips orders no longer `delivered`.
- `genba pr checks` reports CI per delivered PR (`passing`, `failing`, `pending`, `none`, `unknown`), leaves order status unchanged, and exits non-zero on `failing` or `unknown`.
- `pr sync` and `pr checks` require a running daemon (do not auto-start one); `genba order list` makes zero forge calls.
- `genba pr rebase [slug|pr] [--line <name>] [--dry-run] [--json]` rebases open PRs (`apps/genba/src/standalone/rebase.ts`):
  - Numeric `<pr>` queries `forge.getPrInfo` directly with no daemon; `<slug>` or no-arg queries delivered orders from the running daemon (no-arg rebases conflicting PRs only; explicit target also rebases behind branches).
  - Clean fast-path fetches origin into `.worktrees/rebase-pr-<n>`, runs `changeover.worktree`, `quality-gate`, and `outgoingFindings` secret scan, then force-pushes with lease (`replacesSha = origin/<headBranch>`) at zero LLM cost; failure aborts without pushing.
  - Conflict path leaves worktree conflicted, requires `herdr-core` via `herdrCheck` (`hc server status --json`) and fails fast with `hc server start` guidance when unavailable (no headless agent fallback; clean fast-path never requires `hc`), then routes the `rebase` line through `ensureDaemon` with persisted `runOptions` (including `fallbackLine` for `BUILTIN_LINES.rebase` if `.genba/lines/rebase.yml` is absent) so stats persist in SQLite. On escalation, rebase orders preserve the PR title and attach `genba:rebase` ([Forge Delivery and Safety](./forge-delivery-and-safety.md)).

## Issue-Backed Orders & Polling

- Orders are backed by forge issues (migrations `0007_order_issue_ref.sql`, `0008_order_run_options.sql`); `manifest.orders` defaults to `{ label: 'genba:order', syncStatusLabels: true, pollIntervalSeconds: 0 }`.
- `genba order inbox|create|import|publish|run` operate on forge issues (`#<n>` or `<n>`). Local `.md` files are supported only for `order publish` and `order run --once` ([issue orders sync notes](../notes/factory/20261229-111037-issue-orders-sync-and-labels.md), [orders publish notes](../notes/factory/20261229-184950-orders-publish-command.md)).
- Optional daemon polling lives in `apps/genba/src/cli/services/issue-poller.ts` via `FactoryOptions.onStarted` (enabled when `manifest.orders.pollIntervalSeconds > 0`), never in `packages/factory` ([daemon issue poller](../notes/factory/20261229-112001-daemon-issue-poller.md)).

## Async `StorePort`, Turso Adapter & Multi-VPS Targeting

- `StorePort` is async (`Promise<...>`), with default local SQLite (`adapters/sqlite/store.ts`) and optional Turso/libsql (`adapters/turso/store.ts`, migration `0009_multi_vps_targeting.sql`).
- `createConfiguredStore` reads `GENBA_DB_URL` and `GENBA_DB_TOKEN` from env only (falling back to local SQLite with warning when missing); `GENBA_MACHINE_ID` defaults to `os.hostname()`.
- `genba store push [--json]` (`apps/genba/src/standalone/store-push.ts`, `packages/factory/src/adapters/turso/push.ts`) idempotently pushes local orders (deduped on `slug`) and jobs (namespaced `${machineId}:${localJobId}`) to Turso without pushing secrets ([Turso store notes](../notes/factory/20261229-192442-turso-store-and-push-invariants.md)).

## Cell Scale-Down Draining

- `genba scale <cells> [--force]` stops idle cells first (highest slot first) and marks excess running cells as `draining` so they finish their active job before stopping. `--force` and `genba stop` kill excess running cells immediately ([cell scale drain](../notes/factory/20261227-220950-cell-scale-drain.md)).

## Stats & Metrics (`genba stats`)

- `GET /stats` (`statsContract` in `packages/contracts/src/factory.contract.ts`, `statsProcedure`) reads orders, `store.listJobs()`, incidents, and `store.listSteps()`, then aggregates via pure `computeStats` (`packages/factory/src/domain/stats.ts`).
- `flakyChecks` in `totals` and `byLine` counts total flaky pass events (`evidence.flaky === true`) from `order_steps.evidence` (no DB migration), respecting `line` and `since` filters via each step's order bucket.
- Optional query filters: `line` and `since` (`parseSince` accepts `<n>m|h|d|w` or ISO date/datetime; invalid values return `400` `invalid`).
- `since` filters jobs by `job.startedAt >= sinceIso`, and includes orders created at/after `sinceIso` or having any matched job.
- `env_error` is not a distinct `jobs.status`: `computeStats` splits `failed` jobs into `envErrorJobs` vs `failedJobs` by matching `env_error` incidents on `(orderId, stepId)` with `incident.createdAt` within `[finishedAt, finishedAt + 1000ms]`.
- `durationMs`, `costUsd`, and token `usage` use null-safe sums while counting `missingCostJobs` and `missingUsageJobs`; retries count jobs with `attempt > 1`; `topOrders` caps at 10 sorted by cost then duration. Runners reporting `usage` without explicit `costUsd` estimate `costUsd` via `@repo/runners/pricing` (`DEFAULT_MODEL_PRICING` plus optional `manifest.pricing` overrides; unknown models stay `undefined`), and interactive Antigravity jobs populate `session`, `usage`, and `model` via operator metadata and transcript fallback ([antigravity transcript usage](../notes/runners/antigravity-transcript-usage.md)).
- `genba stats [--json] [--line <name>] [--since <iso|duration>]` requires a running daemon (no auto-start), makes zero forge calls, and emits the contract body without `code` under `--json`.

## Events Outbox & SSE Replay

- `events` table (`packages/factory/src/db/schema.ts`, migration `0006_events_outbox`) stores `seq` (autoincrement PK), unique `id`, `type`, JSON `payload`, and `occurred_at`.
- `StorePort` exposes `appendEvent(event)` returning the assigned `seq` and `eventsSince(sinceSeq, limit?)` ordered ascending.
- `createEdaEventBus` (`packages/factory/src/adapters/eda/event-bus.adapter.ts`) backs `EventBus` via `@repo/eda/eda` and `rxjs`: persists each event before emitting with its `seq`, and isolates throwing subscribers through `onError(error, streamIndex)` (default `console.error`).
- `GET /api/v1/snapshot` (`snapshotContract`, `snapshot.procedure.ts`) returns `{ unchanged: true, seq }` when `sinceSeq === latestEventSeq()`, else `{ unchanged: false, seq, health, orders, incidents, stats }` in one call with zero forge calls; `health` exposes `eventSeq`.
- `GET /events` emits `id: <seq>` on each frame, prefers valid `Last-Event-ID` over `?since=<seq>` (invalid `?since=` returns `400`; malformed `Last-Event-ID` falls back to live-only), flushes `: connected\n\n` immediately when replay writes zero events, and logs write errors via `onStreamError`.
- Reconnect handoff subscribes before replay or `: connected\n\n`, buffers live events during `SSE_REPLAY_LIMIT` (`500`) chunked reads, and deduplicates with `seq > lastSeq`.
- `POST /cells/events` (`recordCellEventContract`, cell-authenticated `recordCellEventProcedure`) ingests runner-agnostic agent telemetry (`orderId?`, `stationId?`, `kind`: `status | turn | foreground | finished | lost | restarted`, `state?`, `turn?`, `detail?`) and publishes `FactoryEvent` (`type: 'agent'`, `status: state ?? kind`, `detail` joining `kind`, optional `turn=<n>`, and optional `detail`) to the outbox and `GET /events` SSE ([herdr-core event stream](../notes/runners/herdr-core-event-stream.md)).
