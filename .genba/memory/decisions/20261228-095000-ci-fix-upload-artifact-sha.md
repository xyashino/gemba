---
scope: ci
summary: Pin valid actions/upload-artifact v4 SHA in release workflow
why: Release workflow failed at job setup because the previous upload-artifact commit SHA did not exist
date: 2026-12-28
tags: [release, ci]
---

- Update `actions/upload-artifact` in `.github/workflows/release.yml` to `ea165f8d65b6e75b540449e92b4886f43607fa02` (v4)
