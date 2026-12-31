---
scope: genba
summary: Isolate XDG_STATE_HOME in tests and scope order projectId
why: Prevent test runs from overwriting host ~/.local/state/gc/cli-token and ensure order create/publish/run scope submissions to the resolved project
date: 2026-12-31
---

- Stubbed `XDG_STATE_HOME` to each test temp dir in `apps/genba-core/src/__tests__/{pr,rebase,sync}.test.ts` so `cli-token` writes never poison the live host `gc` daemon
- Resolved `projectId` via `resolveProjectOf` in `runCreate --import`, `runPublish --import`, and `submitAndFollowOrder` in `apps/genba-core/src/cli/commands/orders.ts`
- Added unit tests for project-scoped order creation and publishing in `orders-inbox-create.test.ts` and `orders-publish.test.ts`
