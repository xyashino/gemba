---
scope: genba/dashboard
summary: Lock genba cell tab bar and hide dashboard from sidebar list
why: Keep genba cell tabs select-only without accidental close/create actions and keep dashboard reachable only via the header button
date: 2026-12-27
tags: [herdr, sidebar, tabs, dashboard]
---

- Add `sheet-tabs-genba` mod in `packages/herdr-genba-mod/mods/sheet-tabs-genba/` and wire it in `apps/genba/src/cli/commands/herdr.ts` (`--sidebar`)
  - On `genba:*` cell spaces, hide tab close and new-tab buttons, disable tab context menu/rename/drag, and allow tab selection only
  - Write to a personal `layouts/genba.json` (seeded from `main.json`) and set `shared.json` `layout: "genba"` so `herdr-app` never overwrites it on restart
- Update `packages/herdr-genba-mod/mods/sheet-side-genba/spaces.js`
  - Hide `genba:*:dashboard` from the sidebar space list and highlight the `現場` trigger button when active
  - Hide the `tabs` layout block while the `dashboard` space is active and restore it on other spaces
