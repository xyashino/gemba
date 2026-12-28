---
title: herdr-app dashboard modal text input and inbox refresh
summary: genba-dashboard uses manual on_key_down buffers with paused polling and tolerant inbox fetches
paths:
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/new-order-modal.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/core/actions/new-order.ts
sources:
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/new-order-modal.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/core/actions/new-order.ts
  - .genba/memory/decisions/20261227-213950-genba-add-dashboard-inbox-create.md
verifiedAt: 183c06d
---

# herdr-app dashboard modal text input and inbox refresh

In `packages/herdr-genba-mod/mods/genba-dashboard/main.js`:

- Text fields in the `+ New Order` modal use a manual buffer driven by `cx.focus_handle()`, `.track_focus(this.modalFocus)`, and `.on_key_down((e, cx) => this.handleModalKey(e, cx))` instead of a native input primitive.
- `keyTextOf(e)` reads `e.key_char` first, maps `space` to `' '`, and falls back to single-char `e.key` with a US `SHIFT_CHAR_MAP` when `e.modifiers?.shift` is set.
- `cx.read_from_clipboard()` is handled as either a direct string or a Promise; newlines are stripped for single-line fields (`title`, `slug`) and kept for `body`.
- The `cx.timer.every` poll skips refresh while `this.newOrderOpen` is true so background updates do not fight active modal input.
- `genba orders inbox --json` is fetched alongside queue/incidents/stats with `.catch(() => null)` so inbox errors degrade to `Inbox unavailable` without failing the Queue tab.
