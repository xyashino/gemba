---
title: Unignored .bun-build temp artifacts in apps/genba
summary: .gitignore does not ignore *.bun-build; stray Bun build binaries in apps/genba/ can get committed and fail audit
sources:
  - .gitignore
paths:
  - .gitignore
  - apps/genba/**
verifiedAt: d5f8fd1
---
# Unignored .bun-build temp artifacts

- `.gitignore` does not list `*.bun-build`.
- Interrupted or leftover Bun compile runs can drop `apps/genba/.<hash>.bun-build` (~100 MB binary) in the worktree; committing it violates the no-artifacts rule and fails audit.
- Check `git status` before committing and remove stray `*.bun-build` files.
