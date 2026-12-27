---
scope: runners
summary: Enable herdr-core keep recovery with bounded grace timer
why: Survive holder crashes and signal loss via OSC 7577 resume instead of failing stations immediately
date: 2026-12-27
sources:
  - packages/runners/src/herdr-core.ts
  - packages/cell/src/runtime/deps.ts
tags: [runners, herdr-core, recovery]
---

- Enable `keep: true` on agent station `terminal.run` calls; leave `logs` tab unkept.
- Remove `lost` from `TERMINAL_END_KINDS` in `createHerdrCoreRunner`.
- Enter `recovering` on `lost` event or missing terminal in snapshot, emit `[FACT]_HERDR_LOST`, start bounded grace timer (`30_000ms` default, `HerdrCoreDeps.recoveryGraceMs` override).
- Exit `recovering` on `restarted` event or `live` snapshot/`terminal.get`, clear timer, keep `wait()` pending, emit `[FACT]_HERDR_RESTARTED`.
- Resolve `wait()` with `LOST_EXIT` (`-1`) if grace timer expires without recovery.
- Return `false` from `send()` and `interrupt()` without RPC calls while `recovering`.
- Clear recovery timer, call best-effort `terminal.keep` with `keep: false`, and kill terminal on `abort()`.
- Remove `lost` from `TERMINAL_EVENT_KINDS` in `createCellEventForwarder` so `lastByAddress` persists across recovery.
- Accept `keep` on `terminal.run` and handle `terminal.keep` in `fake-hc.ts`.
