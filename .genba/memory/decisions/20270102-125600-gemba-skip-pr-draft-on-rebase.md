---
scope: gemba/rebase
summary: Keep PR untouched on rebase escalation and post andon to issue
why: Rebase escalations flipped existing PRs to draft and overwrote their description with the incident dump
date: 2027-01-02
tags: [rebase, andon, pr, issue]
---

- Skip `pushBranch` and `forge.publishPr` during `runEscalation` when `rebase` is true in `packages/cell/src/runtime/station-deliver.ts`.
- Keep all rebase escalation/andon details strictly on the issue (comment on the existing order issue when `issueNumber` is set, otherwise create a separate andon issue).
- Update `packages/cell/src/__tests__/rebase-runtime.test.ts` to assert PR is untouched for both linked-order and orphan-PR rebase escalations.
