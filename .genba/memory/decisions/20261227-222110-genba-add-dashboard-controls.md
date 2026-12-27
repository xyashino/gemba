---
scope: genba/dashboard
summary: Extend genba-dashboard UI with existing CLI and git controls
why: Expose Pull, Rebase, Clean, Start/Stop, CI badges, step timelines, Stats ranges, and Inbox order preview/add without waiting on new CLI commands
date: 2026-12-27
tags: [herdr, dashboard, ui]
---

- Add header controls to `packages/herdr-genba-mod/mods/genba-dashboard/main.js`
  - `Pull` runs `git pull --ff-only` and refreshes Queue and Inbox
  - `Rebase` runs `genba rebase --json` with 5-minute timeout and result summary
  - `Clean` and `Stop` use two-click confirmation; `Start` appears when daemon is offline
- Upgrade Queue, Incidents, and Stats tabs
  - Fetch `genba queue --all --json` and `genba checks --json` for full list and CI badges
  - Lazy-load `genba order <slug> --json` on expand for step timeline and `waitingOn`
  - Add per-order `Rebase`, clickable PR/issue URLs, clickable Cell jump (`space.select`), two-click confirm on destructive actions, and Stats `--since` range pills
- Add `Inbox` tab for `orders/*.md` preview and selective single-order `Add` via `genba orders import <path>`
