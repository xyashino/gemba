---
scope: genba/factory
summary: "Revert Turso StorePort and multi-VPS targeting PR #265"
why: Roll back pluggable StorePort, Turso adapter, and multi-VPS targeting from main
date: 2026-12-29
---

- Reverted commit `903eafb` (`feat(factory): add pluggable StorePort with Turso adapter and multi-VPS targeting (#265)`)
- Restored synchronous SQLite store, removed Turso adapter, `genba store push`, and migration `0009_multi_vps_targeting.sql`
