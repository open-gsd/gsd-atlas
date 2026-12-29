# Phase 6: Code Map, codegraph Adapter and Code History - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md. This log keeps the alternatives that were considered.

**Date:** 2026-12-29
**Phase:** 6-code-map-codegraph-adapter-and-code-history
**Areas discussed:** Todos and added scope, STE100 for AI-facing text, Worktree lifecycle, codegraph on the machine, Touch and history answers, Planner and evaluation, Folded todos, Further areas

---

## Todos and added scope

### Which pending todos should be folded into Phase 6?

| Option | Selected |
|--------|----------|
| Host and code map leftovers | ✓ |
| Move to TypeScript 7 | ✓ |
| Allowed range for the hook port | ✓ |
| None |  |

**Notes:** Added by the owner: "incorporate ASD-STE100 in all AI facing markdown, whether its a skill or command, we must use STE100 (https://www.asd-ste100.org) this includes previously written things in the earlier phases, must be updated as part of this phase"

---

## STE100 for AI-facing text

### Which text must follow ASD-STE100?

| Option | Selected |
|--------|----------|
| Skills, CLAUDE.md, tool texts |  |
| AI-facing Markdown only |  |
| Also OKF files | ✓ |

### How is conformance checked?

| Option | Selected |
|--------|----------|
| Automatic check plus review | ✓ |
| Review only |  |
| Automatic check only |  |

### Who provides the copy of Issue 9?

| Option | Selected |
|--------|----------|
| The owner requests a copy | ✓ |
| Work from public summaries | ✓ |

**Notes:** "1 awill happen but work from public summaries as well". Later: "asd-ste100_issue9.pdf is in ~/Downloads folder". The agent read its terms: no reproduction or distribution without written permission.

---

## Worktree lifecycle

### When is a new worktree of a built repository indexed?

| Option | Selected |
|--------|----------|
| At its first question | ✓ |
| Only on build |  |

### Asleep after how long without a request?

| Option | Selected |
|--------|----------|
| 30 minutes | ✓ |
| 2 hours |  |
| 8 hours |  |

### Forgotten after how long unused, when the folder still exists?

| Option | Selected |
|--------|----------|
| 14 days | ✓ |
| 3 days |  |
| Never by time |  |

### What does a first question do while Atlas catches up?

| Option | Selected |
|--------|----------|
| Wait briefly, then answer | ✓ |
| Answer at once |  |
| Wait until current |  |

---

## codegraph on the machine

### How does codegraph reach the machine?

| Option | Selected |
|--------|----------|
| On request by a command | ✓ |
| With Atlas, optional |  |
| Offered during init |  |

### Where does its database go?

| Option | Selected |
|--------|----------|
| In the worktree, ignored | ✓ |
| In a mirror folder |  |
| Ask upstream first |  |

### What about a .codegraph folder of the person's own?

| Option | Selected |
|--------|----------|
| Use a separate folder | ✓ |
| Share the folder |  |
| Leave codegraph out there |  |

### Which back-end answers TypeScript until the evaluation is read?

| Option | Selected |
|--------|----------|
| Alpha answers, codegraph shadows | ✓ |
| Alpha answers, no shadow by default |  |
| codegraph answers, alpha shadows |  |

---

## Touch and history answers

### How do agents reach touch?

| Option | Selected |
|--------|----------|
| Extend atlas_impact | ✓ |
| Add an atlas_touch tool |  |

### What comes first in a touch answer?

| Option | Selected |
|--------|----------|
| Direct users, then tests | ✓ |
| Summary first |  |
| Tests first |  |

### How is a possibly incomplete list told?

| Option | Selected |
|--------|----------|
| At the top, with places | ✓ |
| In a gaps section |  |
| On each affected section |  |

### How much does a history answer show?

| Option | Selected |
|--------|----------|
| Latest 10 commits | ✓ |
| Latest 10, with authors |  |
| Only the last change |  |

---

## Planner and evaluation

### What does gsd-core's planner receive?

| Option | Selected |
|--------|----------|
| Short brief with pointers | ✓ |
| Full answer |  |
| Rules and warnings only |  |

### What if a phase names no targets yet?

| Option | Selected |
|--------|----------|
| Rules, and say what is missing | ✓ |
| Guess from the phase text |  |

### Which repositories supply the commit cases?

| Option | Selected |
|--------|----------|
| gsd-core and gsd-atlas | ✓ |
| Also another public repo |  |

### Who reads the first twenty keys?

| Option | Selected |
|--------|----------|
| The owner reads all twenty | ✓ |
| Another team member reads |  |

---

## Folded todos

### Which compiler does Atlas ship?

| Option | Selected |
|--------|----------|
| Decide after a trial | ✓ |
| Ship 7.x |  |
| Keep shipping 6.0.3 |  |

### How does the hook port range work?

| Option | Selected |
|--------|----------|
| User setting for a range | ✓ |
| User setting for one port |  |

---

## Further areas

### How is the work cut?

| Option | Selected |
|--------|----------|
| One phase, ordered blocks | ✓ |
| Split into two phases |  |
| One phase, one delivery |  |

### How much may the shadow run load the machine?

| Option | Selected |
|--------|----------|
| Idle time and a sample | ✓ |
| Every question, in idle time |  |
| Only in the team's evaluation |  |

### What if the next codegraph version fails the check?

| Option | Selected |
|--------|----------|
| Stay and report upstream | ✓ |
| Adapt before the release |  |

### What does the agent see when codegraph fails?

| Option | Selected |
|--------|----------|
| Other back-end plus a note | ✓ |
| Only a gap |  |

---

## Claude's Discretion

None was handed over. Points that were not discussed are listed in 06-CONTEXT.md under "Left to research and planning".

## Deferred Ideas

None.
