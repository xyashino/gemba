---
scope: genba/herdr
summary: Restyle genba-herdr dashboard UI in Japanese pixel art
why: Align Herdr dashboard UI with the Japanese 16-bit pixel-art aesthetic and move target selector into the primary header row
date: 2026-12-31
---

- Replaced SVG backdrops with 16-bit Japanese pixel-art `backdrop-dark.jpg` and `backdrop-light.jpg` and updated `mods.ts` + `install-mod.ts` to sync binary mod assets
- Replaced `torii-mon.svg` and `kumiko.svg` with `crispEdges` pixel-art SVGs and added pixel-art `genba-logo.svg` in header
- Applied Balanced Pixel UI across `genba-dashboard` and `sheet-side-genba` (0px sharp corners, 2px pixel bevels on buttons/cards/modals, square status pips, pixel hanko seal and Andon indicator)
- Moved target picker trigger into primary header row beside `GENBA Floor` and aligned popover directly underneath
