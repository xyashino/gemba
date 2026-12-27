---
scope: genba/cli
summary: Add inbox preview and new order modal to genba-dashboard
why: Lets operators inspect orders/*.md, import ready files, pull updates, and create queued orders from herdr-app
date: 2026-12-27
tags: [herdr, mod, dashboard, inbox, orders]
---

- Add `Inbox` tab backed by `genba orders inbox --json` with a badge counting `ready` files
- Sort inbox files by state (`ready`, `invalid`, `not_queued`, `known`) then alphabetically
- Preview selected file metadata (`slug`, `line`, `priority`, `parentSlug`, `error`) and markdown body
- Add per-row `Add` button running `genba orders import <path>`, plus toolbar `Add all ready` and `Pull` (`git pull --ff-only`)
- Add header `+ New Order` modal with `title`, optional `slug`, `line`, `priority`, optional `parent`, and multi-line `body` buffer submitting via `genba orders create ... --import --json`
- Refresh both Queue and Inbox and show a status notice after adding or creating an order
