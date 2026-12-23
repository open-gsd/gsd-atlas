---
phase: quick-261223-h0d
plan: 01
status: complete
completed: 2026-12-23
commits: [25c2f4a, 830e8f7]
---

# Quick task 261223-h0d: newest package versions for the alpha

The packages Atlas relies on are at their newest versions, with two exceptions.

| Package | Before | Now |
|---|---|---|
| web-tree-sitter (ships) | 0.27.1 | 0.27.3 |
| tree-sitter-cli | 0.27.1 | 0.27.3 |
| better-sqlite3 (test, optional peer) | 13.0.3 | 13.2.0 |
| eslint | 10.12.0 | 10.17.0 |
| typescript-eslint | 8.71.2 | 8.77.0 |
| typescript-7 (test alias) | 7.0.2 | 7.1.2 |
| @types/node | 24.19.2 | 24.19.5 |

Exceptions: `typescript` stays at 6.0.3 for the alpha (decision of the Open GSD team, 2026-12-23; the move to 7.x is a pending todo), and `@types/node` follows Node 24, the lowest version Atlas supports.

`@modelcontextprotocol/server` 2.6.0 is the newest version already. Its release notes from 2.4.0 to 2.6.0 need no change in `src/mcp-shim`.

## Checks

- Full suite on 830e8f7: 5649 tests, 5646 pass, 0 fail, 3 skipped. Lint, typecheck, schema check and build pass.
- `grammar:verify` on darwin-arm64: the rebuilt grammars equal the committed ones. Linux is checked by CI.
- `npm audit --omit=dev`: nothing. With the development packages: 4 moderate, all through `c8`, which is at its newest version; before, 13 moderate and 1 critical.

## Deviations

- Two tests expected the 7.0 package. The 7.1 layout is now tested against the real package and the 7.0 layout against a fixture. Product code did not change.
- Two end-to-end tests failed on a busy machine in earlier full runs, because one of two compared answers was given during the start-up Reconcile. They now wait for it.
- Left alone: `src/tenant/overlay.test.ts` "tracer" failed once in the first full run. The leader's dirty sentinel was in the first snapshot and gone in the second; probably the leader's own indexing finished in between.
