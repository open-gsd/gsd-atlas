---
status: complete
---

# Quick task 261225-u6p: is Atlas ready to run beside gsd-core development?

**Answer: no-go for `init`; the command line alone can be used in one worktree.** The reasons, numbers, setup sequence, way back and gaps are in `261225-u6p-FINDINGS.md`.

## What was done

- Three trials of the published 0.1.0-alpha.1 against a public clone of gsd-core, each in a home of its own behind a sandbox: setup and way back, many worktrees and a host in trouble, blocks and answers judged by hand.
- Of the twelve checks, H1, H3, H4, H6, H9 and U1 to U3 passed. H2, H5, H7 and H8 failed.
- The two faults that decide the answer were checked again in the raw results and in the code: four edit hooks at once wait for each other, and a worktree deleted without git while no host runs stops live indexing.

## Deviations from the plan

- The three tasks ran side by side, and the FINDINGS were put together from their reports.
- One trial script ran ten queries with a wrong sandbox setting. All ten failed without effect and were repeated.
- The plan's automated count of the result rows was not run, because a guard on this machine refuses that kind of count. The twelve rows were read instead.

## Not done

- No product code was changed and no gap was fixed.
- No real agent session was run. The FINDINGS list what else is open.
