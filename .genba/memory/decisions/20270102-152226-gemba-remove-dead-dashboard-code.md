---
scope: gemba/dashboard
summary: Remove dead gemba-dashboard symbols and stale README refs
why: Drop unused modal, target-picker, and pull leftovers plus removed package mentions from README.
date: 2027-01-02
---

- Removed unused `gemba-dashboard` state, facade, and repository symbols (`targetPickerOpen`, `toggleTargetPicker`, `closeTargetPicker`, `selectFilter`, `selectPage`, `pullRepo`, `PULL_TIMEOUT_MS`).
- Removed leftover modal and draft helpers/types (`MODAL_FIELDS`, `ModalField`, `formatCreatedOrderNotice`, `slugifyTitle`, `emptyOrderDraft`, `validateOrderDraft`, `ValidatedOrderDraft`, `keyTextOf`, `parseCreatedOrder`).
- Removed transitive dead constants/types (`SLUG_RE`, `ISSUE_REF_RE`, `SHIFT_CHAR_MAP`, `CreatedOrderResult`, `OrderDraft`, `KeyInput`).
- Deleted corresponding dead unit tests and mock fields in `apps/gemba-herdr/src/modules/gemba-dashboard/__tests__/`.
- Dropped stale `packages/host` and `packages/herdr-genba-mod` mentions from `README.md`.
- Confirmed zero tracked files remain under `apps/genba-core`, `apps/genba-herdr`, `packages/herdr-genba-mod`, `packages/eslint-config`, and `packages/host`.
