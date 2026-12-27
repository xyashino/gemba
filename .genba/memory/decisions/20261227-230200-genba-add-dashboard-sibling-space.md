---
scope: genba/dashboard
summary: Open genba-dashboard in a sibling dashboard space
why: Opening the dashboard tab inside cell_1 cluttered the cell workspace; a dedicated sibling space keeps cells isolated
date: 2026-12-27
tags: [herdr, sidebar, dashboard]
---

- Update `packages/herdr-genba-mod/mods/sheet-side-genba/spaces.js`
  - Open or focus `genba:<repo>:dashboard` via `space.new` + `tab.new` (and close the initial empty shell tab) instead of opening a tab inside `cell_1`
  - Hide `dashboard` from the sidebar list so it is only reachable via the `現場` trigger button (highlighted when active)
  - Hide the `tabs` layout block while the `dashboard` space is active and restore it on other spaces
- Add `sheet-tabs-genba` mod and wire it in `genba herdr install-mod --sidebar`
  - On `genba:*` cell spaces, hide tab close and new-tab buttons and allow tab selection only
