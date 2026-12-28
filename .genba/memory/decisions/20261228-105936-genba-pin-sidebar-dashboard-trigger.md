---
scope: genba/dashboard
summary: Pin always-visible Genba dashboard trigger in sidebar
why: Keep dashboard trigger reachable in expanded and collapsed rail modes and detect ~/.local/bin/genba without PATH
date: 2026-12-28
tags: [herdr, dashboard, sidebar, probe]
---

- Add `renderGenbaTopTrigger` in `packages/herdr-genba-mod/src/modules/sheet-side-genba/presentation/genba-trigger.ts` for expanded `現場 Genba` and collapsed `現場` rail modes
- Mount trigger directly below `Search or run` in `packages/herdr-genba-mod/src/modules/sheet-side-genba/upstream/main.ts` and highlight when any `genba:*:dashboard` space is active
- Add `resolveGenbaDashboardTarget` in `packages/herdr-genba-mod/src/modules/sheet-side-genba/domain/genba-spaces.ts` selecting active space machine/folder, local, or first connected machine with Genba
- Add `openDashboard(cx)` and optional `preferredFolder` on `openGenbaDashboard` in `packages/herdr-genba-mod/src/modules/sheet-side-genba/upstream/spaces.ts`; keep per-machine `現場` badges when expanded
- Add `~/.local/bin/genba --version` fallback via `sh -c '"$HOME/.local/bin/genba" --version'` in `packages/herdr-genba-mod/src/modules/sheet-side-genba/core/genba-probe.ts`
- Add unit tests for fallback probe and dashboard target resolution in `packages/herdr-genba-mod/src/modules/sheet-side-genba/__tests__/genba-sidebar.test.ts`
