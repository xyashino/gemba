---
scope: genba/dashboard
summary: Open genba-dashboard in a sibling dashboard space
why: Opening the dashboard tab inside cell_1 cluttered the cell workspace; a dedicated sibling space keeps cells isolated
date: 2026-12-27
tags: [herdr, sidebar, dashboard]
---

- Update `packages/herdr-genba-mod/mods/sheet-side-genba/spaces.js`
  - Open or focus `genba:<repo>:dashboard` via `space.new` + `tab.new` (and close the initial empty shell tab) instead of opening a tab inside `cell_1`
  - Sort `dashboard` first inside the `genba` sidebar group alongside `cell_1`
