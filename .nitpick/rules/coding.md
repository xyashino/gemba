1. (A) Turbo minimal code
2. (A) Comments (including JSDoc) are banned by `repo/no-comments`. Write self-explanatory code instead. Rare non-obvious platform/security workarounds must use `// oxlint-disable-next-line repo/no-comments -- <why>`.
3. (A) Inline exports. Declaration order top to bottom, one block per kind, never interleaved: (1) constants (private and exported together, a constant that module-level code reads at load time goes above its reader), (2) types/interfaces, (3) private helper functions, (4) exported functions. No `const` / `interface` / `const` alternation.
