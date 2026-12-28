---
scope: genba/dashboard
summary: Render local dashboard trigger without remote hosts
why: Single-machine herdr-app setups skipped the machine header so the dashboard button never rendered; also fix Windows URL opener and APPDATA fallback
date: 2026-12-28
tags: [herdr, dashboard, sidebar, windows]
---

- Render a local header with the `現場` dashboard trigger in `packages/herdr-genba-mod/mods/sheet-side-genba/spaces.js` when no remote machines are configured (`!remote.length`) and `hasGenba(null, rows)` is true
- Re-probe `genba --version` on refresh when previously unavailable instead of caching `false` permanently
- Use `cmd /c start "" <url>` on Windows in `packages/herdr-genba-mod/mods/genba-dashboard/main.js`
- Fall back to `%APPDATA%\herdr-app` on `win32` in `apps/genba/src/cli/commands/herdr.ts` and declare `APPDATA` in `turbo.json`
- Bump `apps/genba/package.json` to `0.1.1`
