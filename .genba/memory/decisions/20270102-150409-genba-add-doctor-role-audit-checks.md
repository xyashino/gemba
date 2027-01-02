---
scope: genba
summary: Add dead-code, duplication and invocation-path checks to doctor role
why: Catch orphaned leftovers, reimplemented helpers/constants and mixed command aliases during audits
date: 2027-01-02
sources:
  - packages/cell/src/builtin/roles/suggest/doctor/ROLE.md
  - .genba/roles/doctor.md
tags: [genba, cell, doctor, audit]
---

- Add three blocking checks to `packages/cell/src/builtin/roles/suggest/doctor/ROLE.md` and `.genba/roles/doctor.md`
  - Dead code: flag orphaned state, facade/action methods, constants, types, helpers or test-only exports left after removals
  - Duplication: flag reimplemented helpers, protocol constants, CLI wrappers or raw shell calls when shared helper/package exists within import boundaries
  - Invocation paths: flag mixing legacy aliases with canonical commands or APIs in same module
- Keep frontmatter, placeholders, output contract and other roles unchanged
