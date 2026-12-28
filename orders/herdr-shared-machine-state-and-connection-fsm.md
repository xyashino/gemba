---
title: Unify Herdr machine state and switch genba-dashboard to connection FSM
line: feature
type: feat
priority: high
depends_on: cli-ssh-tunnel-client
plan: ssh-tunnel-comms
---

## Objective

Share Herdr machine health between `sheet-side-genba` and `genba-dashboard`, replace flat dashboard sync booleans with an explicit connection state machine, and trigger on-demand local/SSH Genba connections only while the dashboard is open and visible.

## Context

- `cli-ssh-tunnel-client` provides on-demand local/SSH connection discovery (`genba tunnel connect|status|disconnect --json`), plain-SSH tunneling, private `0600` caching, `401`/`ECONNREFUSED` recovery, and idle teardown.
- Architectural boundary: **Herdr plugin is UI-only** — it only triggers `connect(target)` / `disconnect()`, consumes streamed state/events IN, and sends typed actions OUT. It never manages SSH flags, remote ports, or `cli-token` storage itself.
- Current bugs and bottlenecks in `packages/herdr-genba-mod`:
  1. **Machine-state blind spot**: `sheet-side-genba/upstream/spaces.ts` polls `hc machine ls --json` every 15s (states: `connected`, `unreachable`, `needs_login`, `asleep`, plus `reconnecting`) and probes `genba --version` per machine in `core/genba-probe.ts`, but never shares this with `genba-dashboard`. `genba-dashboard` discovers targets only from `spaces()` (`domain/targets.ts`), blindly runs `genba` commands on offline/needs-login machines, and falsely offers `Start Factory`.
  2. **Implicit boolean state machine**: `genba-dashboard/core/store.ts` and `presentation/main.ts` spread connection/sync state across flat flags (`loading`, `busy`, `snapshotSupported`, `pendingRefresh`, `activityLoading`, `error`, `queue === null`, `targetGeneration`, `eventsLoopActive`), allowing inconsistent states (e.g. stale `queue` + `error` + active `eventsLoop`).
  3. **Discarded events & uncancellable SSH execs**: `core/actions/events-loop.ts` spawns `genba events wait` every 25s, throws away `parsed.events`, and runs a full `genba snapshot --json`. Switching targets bumps `targetGeneration` but leaves old 25s subprocesses running (eating Herdr's 16-exec-per-machine limit).
  4. **No visibility pause**: `genba-dashboard/presentation/main.ts` runs timers even when `!window()?.visible` (unlike `sheet-side-genba` which checks `window()?.visible`).
- Known legacy fallback pitfall (from `.genba/memory/notes/runners/20261228-165921-herdr-dashboard-snapshot-events-wait.md`): when falling back to legacy `snapshot` + `events wait` on older `genba` binaries, bumping `lastEventSeq` before `refreshDashboard` must pass `{ forceSnapshot: true }` (omitting `--since-seq`), or `genba snapshot` returns `{ unchanged: true }` and drops updates.
- `herdr.shared(key)` and `herdr.setShared(key, value)` provide reactive cross-mod state in Herdr.
- Build note: `packages/herdr-genba-mod` bundles 4 mods via `bun run build` (`scripts/build-mods.ts`); non-upstream files follow `repo/no-comments` and `repo/no-double-cast`.

## Verify first

- Check inside the Herdr mod runtime (`packages/herdr-genba-mod/src/shared/types/herdr-runtime.d.ts` and `herdr-app check` if installed) whether `fetch()` streaming (`response.body.getReader()`) is available in Herdr's QuickJS runtime:
  - **If streaming `fetch()` is available**: after `genba tunnel connect --json` returns `{ url, token, eventSeq }`, stream `GET <url>/api/v1/events?since=<seq>` directly and send actions over `fetch()` to `<url>`.
  - **If only non-streaming `fetch()` or `herdr.exec` is available**: still trigger `genba tunnel connect --json` once so the persistent SSH tunnel stays open on `127.0.0.1:<localPort>`, and issue cheap local loopback calls against it without per-tick SSH spawns.
  - Note: do not rely on browser `EventSource` (cannot attach `Authorization: Bearer` headers and is not guaranteed in QuickJS).

## Requirements

- **Shared machine registry (`sheet-side-genba` -> `herdr.shared('genba.machines')`)**:
  - Publish `{ name: string | null; target: string | null; via?: boolean; state: 'connected' | 'unreachable' | 'needs_login' | 'asleep' | 'reconnecting'; why?: string; hasGenba: boolean }[]` whenever `refreshMachines` or `probeGenba` updates.
  - Strictly forbid storing any `token`, credential, or secret in `herdr.shared()` or `localStorage`.
- **Explicit discriminated `ConnectionState` FSM (`genba-dashboard/domain/models.ts`)**:
  - `disconnected`
  - `checking_machine`
  - `machine_offline` (`reason`)
  - `needs_login` (`command`)
  - `discovering`
  - `no_daemon`
  - `tunneling`
  - `live` (`seq`, `activity: 'streaming' | 'sending' | 'paused'`)
  - `reconnecting` (`attempt`, `reason`)
  - `error` (`message`)
- **Machine-gated on-demand lifecycle**:
  - Gate every connection attempt on `herdr.shared('genba.machines')`. If the selected remote machine is `unreachable`, `asleep`, or `needs_login`, transition directly to `machine_offline` or `needs_login`, render machine-level guidance, and never show `Start Factory`.
  - Trigger `connect(target)` when the dashboard opens or `selectTarget` switches targets; call `disconnect()` on target switch, close/unmount, or when `!window()?.visible` persists beyond a short pause window.
  - On `401` or `ECONNREFUSED`, transition `live -> reconnecting -> discovering` so the tunnel client re-discovers the remote Factory port/token and resumes from `lastEventSeq`.
- **Incremental event handling & legacy fallback**:
  - Apply incoming live events incrementally where possible (append to `activity`, invalidate only affected `orderDetails[slug]`, avoid reloading `inbox`/`stats` on pure `agent` turn events).
  - Preserve graceful fallback to existing `snapshot` + `events wait` (with `{ forceSnapshot: true }` after `lastEventSeq` bumps) when targeting an older `genba` binary without `tunnel`/`endpoint` support.

## Implementation steps

1. **Verify Herdr runtime transport**: check `fetch()` streaming availability per `## Verify first` and update `packages/herdr-genba-mod/src/shared/types/herdr-runtime.d.ts` with any verified globals (`fetch`, `AbortController`, etc.).
2. **Publish shared machine health**: in `packages/herdr-genba-mod/src/modules/sheet-side-genba/upstream/spaces.ts` and `core/genba-probe.ts`, publish the non-sensitive machine list (`{ name, target, via, state, why, hasGenba }[]`) to `herdr.setShared('genba.machines', ...)`.
3. **Define `ConnectionState` FSM**:
   - Add the discriminated `ConnectionState` union to `packages/herdr-genba-mod/src/modules/genba-dashboard/domain/models.ts` and pure transition functions in `packages/herdr-genba-mod/src/modules/genba-dashboard/domain/connection-fsm.ts`.
   - Replace overlapping sync booleans in `core/store.ts` with `connection: ConnectionState` (keeping `token` strictly in closure/in-memory client state, never persisted).
4. **Implement `GenbaClient` adapter & wire facade**:
   - Add `packages/herdr-genba-mod/src/modules/genba-dashboard/integration/genba-client.ts` implementing `connect(target)`, `disconnect()`, live event subscription, and `send(action)` over the local tunnel (`genba tunnel connect|disconnect --json`), plus graceful fallback for older `genba` binaries.
   - Update `core/facade.ts`, `core/actions/refresh.ts`, `core/actions/events-loop.ts`, and `presentation/main.ts` to drive the FSM, pause/disconnect when `!window()?.visible`, and apply incoming events incrementally.
5. **Update presentation views**: update `presentation/main.ts` and `presentation/header.ts` to render `machine_offline`, `needs_login`, `no_daemon`, `tunneling`, `reconnecting`, and `live` states accurately.
6. **Add tests & ADR**: add unit tests in `packages/herdr-genba-mod/src/modules/genba-dashboard/__tests__/` and `packages/herdr-genba-mod/src/modules/sheet-side-genba/__tests__/` covering machine-state gating, every FSM transition, reconnect/teardown, visibility pause, incremental event updates, and zero secrets in `herdr.shared()`, then run `bun run ci:verify` and `bun run nitpick:check`, and add one ADR entry in `.genba/memory/decisions/`.

## Out of scope

- Replacing `herdr-core` terminal RPC in `packages/runners/src/herdr-core.ts`.
- Building `apps/hub` or `apps/web`.

## Done when

- [ ] `sheet-side-genba` publishes non-sensitive machine health to `herdr.shared('genba.machines')`
- [ ] `genba-dashboard` uses the discriminated `ConnectionState` FSM and never attempts Factory calls or shows `Start Factory` on offline/needs-login machines
- [ ] Opening/closing/switching targets triggers on-demand `connect`/`disconnect` and pauses/disconnects when `!window()?.visible`
- [ ] Incoming live events update `activity` and affected order details incrementally without discarding event payloads
- [ ] No tokens or secrets are stored in `herdr.shared()` or `localStorage`
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
