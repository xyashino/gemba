---
title: Add orders inbox preview and new order modal to genba-dashboard
line: standard
type: feat
priority: medium
depends_on: cli-orders-inbox-and-create
plan: genba-dashboard-controls
---

## Objective

Add an `Inbox` tab in `genba-dashboard` to preview and selectively add `orders/*.md` files, plus a `+ New Order` modal to create and queue orders directly from the UI.

## Context

- `packages/herdr-genba-mod/mods/genba-dashboard/main.js` renders the dashboard using `gpui-kit`, `gpui-base`, and `herdr` (`exec`).
- `genba orders import <path>` already supports importing a single order file.
- Parent order `cli-orders-inbox-and-create` provides `genba orders inbox --json` (returning parsed files, queue state, and available `lines`) and `genba orders create ... --import --json`.

## Verify first

- Check `gpui-kit` text input primitives available in `herdr-app` mods (or key-event text entry pattern in `packages/herdr-genba-mod/mods/`).
- Check current state of `packages/herdr-genba-mod/mods/genba-dashboard/main.js` to integrate cleanly with existing tabs and header controls.

## Open decisions

- Multi-line body entry in `+ New Order` modal if `gpui-kit` has single-line input only | Default: support single/multi-line text buffer via `on_key_down` (Enter/Shift+Enter + paste if supported) and show clear validation feedback on submit.
- Inbox sort order | Default: `ready` files first, then `invalid`, `not_queued`, `known`, alphabetically within each group.

## Out of scope

- Editing existing `orders/*.md` files in place.
- Changes to `apps/genba` CLI commands.

## Done when

- [ ] `genba-dashboard` has an `Inbox` tab backed by `genba orders inbox --json` with a badge showing the count of `ready` files.
- [ ] Selecting an inbox file previews its frontmatter metadata (`slug`, `line`, `priority`, `parentSlug`, `error`) and markdown body.
- [ ] Each `ready` inbox file has an `Add` button running `genba orders import <path>`, and the Inbox toolbar has `Add all ready` and `Pull` (`git pull --ff-only`) buttons.
- [ ] Header has a `+ New Order` button opening a modal with `title`, optional `slug`, `line` selector (from `inbox.lines`), `priority` selector, optional `parent` selector (from known orders), and `body`, submitting via `genba orders create ... --import --json`.
- [ ] After adding or creating an order, the dashboard refreshes both Queue and Inbox and shows a status notice.
- [ ] `bun run lint` passes
- [ ] `bun run check-types` passes
- [ ] `bun run format:check` passes
