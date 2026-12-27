---
scope: genba/cli
summary: Add genba-dashboard herdr-app mod with Japanese visual theme
why: Lets users manage queue, incidents, cells, and stats per machine inside herdr-app without a web UI
date: 2026-12-27
tags: [herdr, mod, dashboard, ui]
---

- Add `genba-dashboard` mod in `packages/herdr-genba-mod/mods/genba-dashboard/` with Sumi/Washi dark and light palettes, Seigaiha/Fuji SVG backdrops, Kumiko divider, and Torii crest
- Keep UI labels English-first with only the `現場` hanko seal and `andon` indicator
- Add `.flex_none()` row sizing and Queue pagination (`PAGE_SIZE = 10`, Prev/Next, resets on filter change)
- Add per-machine `現場` launcher button in `sheet-side-genba/spaces.js` probed via `exec('genba', ['--version'], { on: machine })`
- Wire `DASHBOARD_MOD_FILES` (including SVG art assets) into `genba herdr install-mod --sidebar` and Vitest text asset loader
