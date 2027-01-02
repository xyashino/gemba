---
scope: gemba
summary: Hide unused __default__ project and group Queue repo chips
why: Legacy FK seed row duplicated project count and raw names split identical repos across machines
date: 2027-01-02
sources:
  - packages/factory/src/domain/projects.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/domain/board.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/domain/remote-url.ts
tags: [factory, herdr, projects, queue]
---

- Keep immutable `0009_projects.sql` seed row for pre-multi-project FK integrity.
- Add `isPlaceholderProject` and `visibleProjects` helpers in factory and dashboard domains.
  - Omit `id: 'default', rootPath: '__default__'` from `GET /projects`, `GET /snapshot`, `GET /health` `projectsCount`, `Overall`, and `Queue` when zero orders reference it.
  - Keep it visible whenever an order references `project_id = 'default'`.
- Export `isPlaceholderProject`, `projectRemoteUrlOf`, and `visibleProjects` from `domain/remote-url.ts` and reuse in `overall-view.ts`, `board.ts`, and `targets.ts`.
- Normalize Queue repo filter chips by `normalizeRemoteUrl()` when present, else trimmed lowercase project name.
  - Deduplicate identical repos registered across multiple machines into one chip.
  - Resolve orders missing `projectName` from their owning machine's `projects[]` entry before falling back to `projectId`.
