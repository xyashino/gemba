---
scope: genba/dashboard
summary: Show only open PRs in Delivered and auto-sync merged PRs
why: Manual localStorage archiving hid stale delivered orders instead of tracking open PR state and syncing merged PRs to History.
date: 2026-12-29
supersedes: 20261228-233524-runners-move-awaiting-archive-delivered
tags: [dashboard, kanban, pr-sync]
---

- Restrict `Delivered` Kanban column to `delivered` orders with open PR (`prNumber > 0`, `prOutcome` open or unset); route non-open-PR delivered orders to `History`
- Add throttled `schedulePrSync` (`genba sync --json`) during dashboard refresh when open delivered PRs exist; auto-refresh snapshot when PRs merge or close
- Remove manual `localStorage` archiving (`archived-storage.ts`, `archivedSlugs`, `archiveOrder`, `unarchiveOrder`, and `Archive`/`Unarchive` UI controls)
- Update board and facade tests for open-PR partitioning and automatic PR sync
