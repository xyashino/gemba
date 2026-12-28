---
title: Use genba snapshot and events wait tunnel in herdr genba-dashboard
line: standard
type: feat
priority: medium
plan: herdr-live-tunnel
depends_on: cli-snapshot-and-events-wait
---

## Objective

Switch `packages/herdr-genba-mod`'s `genba-dashboard` from spawning 5+ parallel CLI commands on every poll to using a single `genba snapshot --json` call plus a background `genba events wait --json` long-poll loop over `herdr.exec`, with automatic fallback to legacy commands on older `genba` binaries.

## Context

- `cli-snapshot-and-events-wait` adds `genba snapshot [--since-seq <n>] [--stats-since <range>] [--activity-limit <n>] --json` and `genba events wait --since <n> --timeout <ms> --json`.
- Currently `packages/herdr-genba-mod/src/modules/genba-dashboard/core/actions/refresh.ts` runs `Promise.all([getVersion, getQueue, getInbox, getIncidents, getStats, getChecks])` every `REFRESH_MS` (`10000ms`), and `presentation/main.ts` polls `refreshActivity` every `ACTIVITY_REFRESH_MS` (`3000ms`) when the `activity` tab is active.
- `packages/herdr-genba-mod/src/shared/types/herdr-runtime.d.ts` exposes `exec(cmd, args, { on?, cwd?, timeout? })`, `cx.spawn(...)`, and `cx.timer.every(...)`; no WebSocket or EventSource API exists in the plugin sandbox.
- `packages/herdr-genba-mod/src/modules/genba-dashboard/core/facade.ts` resets dashboard state on `selectTarget(target, notify)`.

## Requirements

### 1. Repository & mapper extensions

- Add `getSnapshot(opts: { sinceSeq?: number | null; statsRange: StatsRange; activityLimit?: number })` (`genba snapshot ... --json`) and `waitEvents(sinceSeq: number, timeoutMs: number)` (`genba events wait --since <n> --timeout <ms> --json`, with `exec` timeout at least `timeoutMs + 5000`) to `DashboardRepository` in `packages/herdr-genba-mod/src/modules/genba-dashboard/integration/repository.ts`.
- Add parsers `parseSnapshot(stdout)` and `parseEventsWait(stdout)` in `packages/herdr-genba-mod/src/modules/genba-dashboard/integration/mappers.ts`.

### 2. Single-call snapshot refresh with legacy fallback

- Track `lastEventSeq: number | null`, `snapshotSupported: boolean | null`, and `targetGeneration: number` in `core/store.ts` (reset on `selectTarget` so stale responses from a previous machine/repo are discarded).
- In `core/actions/refresh.ts`, call `repo.getSnapshot(...)` on refresh:
  - When `{ unchanged: true, seq }` is returned, keep existing state intact without re-rendering errors or blanking data.
  - When a full snapshot is returned, populate `version`, `queue`, `inbox`, `incidents`, `stats`, `activity`, and `lastEventSeq` in one pass.
  - Keep `getChecks()` decoupled from the snapshot call and throttled (at most once per 30s or on explicit user Refresh / post-action refresh) so GitHub/GitLab API latency never blocks dashboard updates.
  - If `genba snapshot` exits non-zero due to an unknown command (older `genba` binary on a remote VPS), mark `snapshotSupported = false` for the current target and fall back transparently to the existing multi-command `refreshDashboard` path.

### 3. Background `events wait` long-poll loop

- In `presentation/main.ts` (and/or a dedicated controller helper in `core/`), run a single guarded long-poll loop via `cx.spawn` whenever `snapshotSupported !== false` and `lastEventSeq !== null`:
  - Calls `repo.waitEvents(lastEventSeq, 25000)`.
  - If `targetGeneration` changed while awaiting, discards the result and restarts for the new target.
  - When `events.length > 0`, updates `lastEventSeq` and immediately triggers a snapshot refresh (skipping if `state.busy` or `state.newOrderOpen` is true, and marking a pending refresh once idle).
  - On `timedOut: true`, loops again without triggering a full refresh.
  - On error (daemon stopped, VPS temporarily unreachable), backs off (e.g. `5000ms`) before retrying and never creates overlapping concurrent `waitEvents` calls.
- Keep a low-frequency fallback timer (e.g. `30000ms` when live loop is active, `REFRESH_MS` when in legacy fallback mode) so `inbox` file edits on disk and `checks` still stay fresh.
- When `snapshotSupported === true`, disable the separate 3s `ACTIVITY_REFRESH_MS` polling loop because `activity` updates arrive via snapshot + `events wait`.

## Open decisions

- Fallback poll interval while `events wait` loop is active | default: `30000ms` (keeps `orders/*.md` inbox changes visible even though file edits do not emit Factory events).
- Backoff delay after a failed `waitEvents` call | default: `5000ms`.

## Out of scope

- Building `apps/hub` or multi-machine Fleet UI (future order).
- Changing `herdr` runtime APIs or adding WebSockets to `herdr`.
- Changing PR preview, merge, rebase, or new-order modal behavior.

## Done when

- [ ] Dashboard loads and refreshes via 1 `genba snapshot --json` call instead of 5+ parallel CLI calls when supported
- [ ] `genba checks` runs throttled without blocking snapshot updates
- [ ] Background `genba events wait` loop triggers an immediate refresh when new Factory events arrive, with no overlapping wait calls
- [ ] Switching target (`selectTarget`) invalidates in-flight snapshot/wait results from the previous machine/repo
- [ ] Running against an older `genba` binary without `snapshot` falls back automatically to the legacy multi-command refresh
- [ ] Unit tests in `packages/herdr-genba-mod/src/modules/genba-dashboard/__tests__/` cover `parseSnapshot`, `parseEventsWait`, unchanged snapshot handling, legacy fallback, target-switch stale-response guard, and live-event refresh trigger
- [ ] One ADR entry added in `.genba/memory/decisions/`
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
