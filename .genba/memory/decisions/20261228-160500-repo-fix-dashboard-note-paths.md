---
scope: repo
summary: Fix stale dashboard paths in memory notes
why: Guard check rejected removed mods/genba-dashboard JS sources during PR 226 rebase
date: 2026-12-28
---

- Updated three notes in `.genba/memory/notes/` to reference `packages/herdr-genba-mod/src/modules/genba-dashboard/` TS files
- Restored passing `genba operator done` guard validation after rebasing PR #226 onto `main`
