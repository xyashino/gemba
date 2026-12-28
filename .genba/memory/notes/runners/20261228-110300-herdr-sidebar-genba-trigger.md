---
title: herdr sidebar Genba trigger and probe PATH fallback
summary: Top-level trigger stays visible across rail modes and genba-probe falls back to ~/.local/bin/genba for minimal daemon PATH
paths:
  - packages/herdr-genba-mod/src/modules/sheet-side-genba/**
sources:
  - packages/herdr-genba-mod/src/modules/sheet-side-genba/core/genba-probe.ts
  - packages/herdr-genba-mod/src/modules/sheet-side-genba/domain/genba-spaces.ts
  - packages/herdr-genba-mod/src/modules/sheet-side-genba/presentation/genba-trigger.ts
  - packages/herdr-genba-mod/src/modules/sheet-side-genba/upstream/main.ts
  - packages/herdr-genba-mod/src/modules/sheet-side-genba/upstream/spaces.ts
  - .genba/memory/decisions/20261228-105936-genba-pin-sidebar-dashboard-trigger.md
verifiedAt: 4e9b25e
---

# herdr sidebar Genba trigger and probe PATH fallback

- `genba-probe.ts` runs `genba --version` first; if it exits non-zero or throws, it falls back to `sh -c '"$HOME/.local/bin/genba" --version'` with the same `on` / `timeout: 5000` options. Needed because host `hc` daemons can run with a minimal non-login `PATH` missing `~/.local/bin`.
- Per-machine `現場` badges in `spaces.ts` render only when expanded, so they disappear in collapsed rail mode. `renderGenbaTopTrigger` mounts below `Search or run` in `upstream/main.ts` as `現場 Genba` (expanded) or `現場` (narrow rail) and highlights when any `genba:*:dashboard` space is active.
- `resolveGenbaDashboardTarget` selects target in order: active space if its machine has Genba, local (`null`) if it has Genba, first `state === 'connected'` machine with Genba, active space (even if unprobed), else `{ machine: null, folder: null }`.
