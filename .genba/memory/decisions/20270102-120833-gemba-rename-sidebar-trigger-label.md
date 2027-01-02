---
scope: gemba/herdr
summary: Rename sidebar trigger label from GENBA to GEMBA
why: Match the Gemba rename in the herdr-app sidebar trigger without altering internal genba protocol labels
date: 2027-01-02
sources: [apps/gemba-herdr/src/modules/sheet-side-gemba/presentation/gemba-trigger.ts]
tags: [herdr, sidebar, rename]
---

- Change rendered label in `apps/gemba-herdr/src/modules/sheet-side-gemba/presentation/gemba-trigger.ts` from `'GENBA'` to `'GEMBA'`.
- Keep tooltip (`'Open or focus Gemba dashboard'`), kanji badge (`'現場'`), and internal `genba:` / `genba:host:` / `genba:order` / terminal labels unchanged.
