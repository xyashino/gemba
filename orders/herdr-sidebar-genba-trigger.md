---
title: Pin always-visible Genba dashboard trigger in herdr sidebar
line: standard
type: feat
priority: high
---

## Objective

Add an always-visible top-level Genba dashboard trigger in `sheet-side-genba` (both expanded and collapsed rail modes) and add a `~/.local/bin/genba` fallback to `genba-probe` so the dashboard trigger is never lost when machines are added, folded, or running without `~/.local/bin` on `PATH`.

## Context

- `packages/herdr-genba-mod/src/modules/sheet-side-genba/upstream/main.ts` renders the sidebar top chrome (`Search or run` bar and rail toggle).
- `packages/herdr-genba-mod/src/modules/sheet-side-genba/upstream/spaces.ts` currently renders the `現場` trigger only inside `.when(!collapsed, ...)` on each machine header, hiding it in collapsed rail mode when remote machines exist.
- `packages/herdr-genba-mod/src/modules/sheet-side-genba/core/genba-probe.ts` checks `exec('genba', ['--version'])`, which can fail when `genba` was installed to `~/.local/bin/genba` and the host `hc` daemon runs with a minimal non-login `PATH`.
- `packages/herdr-genba-mod/scripts/build-mods.ts` bundles all 4 mods into `dist/<mod>/main.js`.

## Requirements

- In `packages/herdr-genba-mod/src/modules/sheet-side-genba/upstream/main.ts` (and/or a dedicated typed helper in `presentation/`):
  - Render a prominent top-level `現場 Genba` trigger button directly below the `Search or run` bar when expanded, and as a compact `現場` rail icon button when collapsed.
  - Clicking it opens or focuses the Genba dashboard space for the currently active space's machine and folder (falling back to local / first connected machine with Genba).
  - Highlight the button when a `genba:*:dashboard` space is active.
- Keep existing per-machine `現場` quick-jump badges in `spaces.ts` as secondary shortcuts when expanded.
- In `packages/herdr-genba-mod/src/modules/sheet-side-genba/core/genba-probe.ts`:
  - If `exec('genba', ['--version'])` fails, fall back to probing `~/.local/bin/genba --version` (expanded via `sh -c '"$HOME/.local/bin/genba" --version'` on Unix) before marking unavailable.
- Add unit tests in `packages/herdr-genba-mod/src/modules/sheet-side-genba/__tests__/genba-sidebar.test.ts` covering the `~/.local/bin/genba` fallback probe and target machine selection.
- Add one ADR entry in `.genba/memory/decisions/`.

## Done when

- [ ] Top-level `現場 Genba` button is always visible in both expanded and collapsed sidebar modes, with or without remote machines
- [ ] `genba-probe.ts` detects `genba` via `~/.local/bin/genba` fallback when absent from default `PATH`
- [ ] `herdr-app check packages/herdr-genba-mod/dist/sheet-side-genba` passes (when `herdr-app` is available)
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
