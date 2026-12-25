# Phase 5: Rulebook and Node/TypeScript SDK Facts: First Block and Redirect - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-23
**Phase:** 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redirect
**Areas discussed:** What gets blocked, Commit and CI checks, Overruling a block, Rule files and approval, Changes made another way, Block message, Codex setup, Protected files, Built-in rules and upgrades, Command names, Asking first, Proof on gsd-core

In every question the first option was marked as recommended.

---

## What gets blocked

### Experimental Node APIs

| Option | Selected |
|--------|----------|
| Block all, person can allow | ✓ |
| Block, except release candidates |  |
| Block only with a replacement |  |

**Decision:** Block all levels; approved way is the named replacement, else use a stable API or ask a person to allow this one by name

### Existing breaks in a file

| Option | Selected |
|--------|----------|
| Block only new breaks | ✓ |
| Block any break in the file |  |
| New breaks, plus touched lines |  |

**Decision:** Block only new breaks: compare findings before and after; old ones are advice; commit hook and CI compare against the base commit

### Availability guards

| Option | Selected |
|--------|----------|
| Short list of clear guards | ✓ |
| Short list, block the rest |  |
| No guards for Node |  |

**Decision:** Published short list of provable guard forms; an unreadable guard gives advice

### When to download Node data

| Option | Selected |
|--------|----------|
| On profile confirm | ✓ |
| Only by command |  |
| At first need |  |

**Decision:** On profile confirm, then cheap background rechecks by the resident host, plus an on-demand command

### Deprecated and legacy

| Option | Selected |
|--------|----------|
| Deprecated blocks, legacy advises | ✓ |
| Both block |  |

**Decision:** Deprecated with a named replacement blocks; deprecated without one and all legacy advise

### Which files

| Option | Selected |
|--------|----------|
| All files, same rules | ✓ |
| Shipped code blocks, rest advises |  |

**Decision:** All files, same rules; a person can allow specific APIs or folders

### Engines ranges with several parts

| Option | Selected |
|--------|----------|
| Every version in the range | ✓ |
| Only the lowest version |  |

**Decision:** API must exist in every version of the range, back-ports count, block names the versions missing it

### TypeScript lib and @types @deprecated marks

| Option | Selected |
|--------|----------|
| Same rule as Node deprecated | ✓ |
| Advise only |  |
| Block built-ins, advise @types |  |

**Decision:** Same rule as Node deprecated; Node data wins over @types/node

---

## Commit and CI checks

### How the pre-commit hook is installed

| Option | Selected |
|--------|----------|
| Separate command per repo | ✓ |
| Command that edits existing hooks |  |
| init offers it |  |

**Decision:** Separate per-repo command; adds a hook only if none exists, else changes nothing and prints the line to add; init stays user-level

### CI form

| Option | Selected |
|--------|----------|
| Command plus a copyable example | ✓ |
| Published GitHub Action |  |

**Decision:** CLI command plus a copyable GitHub Actions example; gsd-atlas runs it on itself; no published action

### Unchecked rules in CI

| Option | Selected |
|--------|----------|
| Pass partly, fail if nothing ran | ✓ |
| Always pass, show the count |  |
| Fail on any unchecked rule |  |

**Decision:** Pass with count and reasons when some are unchecked; fail with its own exit code when no rule could be checked

### Which linter findings

| Option | Selected |
|--------|----------|
| Only rules mapped to Atlas rules | ✓ |
| Every error the project's config gives |  |

**Decision:** Only linter rules an Atlas rule names, using the project's own typescript-eslint and config; missing linter = unchecked

### CI without a confirmed profile

| Option | Selected |
|--------|----------|
| Pass with a clear notice | ✓ |
| Fail until confirmed |  |

**Decision:** Pass with findings as advice and a first-line notice that nothing is enforced

### Commit while host is down

| Option | Selected |
|--------|----------|
| Start it, else let commit pass | ✓ |
| Start it, else stop the commit |  |

**Decision:** Hook starts the host as the CLI does and runs the full lane; if that fails the commit passes with a visible warning

---

## Overruling a block

### How a person allows a blocked use

| Option | Selected |
|--------|----------|
| CLI command, saved in the repo | ✓ |
| CLI command, this machine only |  |
| Comment in the code |  |

**Decision:** CLI command in a terminal with reason and typed id; saved as an OKF file in the repository; honoured by edit hooks, commit hook and CI

### Reach of an exception

| Option | Selected |
|--------|----------|
| That API, whole repository | ✓ |
| That API, that file only |  |

**Decision:** One API under one rule, whole repository; can be narrowed to a folder or file

### When an exception ends

| Option | Selected |
|--------|----------|
| When the facts change | ✓ |
| Required end date |  |
| Never |  |

**Decision:** Flagged for review when the underlying fact changes; keeps working until a person decides; end date optional

### Exceptions to business rules

| Option | Selected |
|--------|----------|
| No, only in the business bundle | ✓ |
| Yes, if the rule permits it |  |

**Decision:** Only in the business bundle; the block names that bundle

### What escalation tells the agent

| Option | Selected |
|--------|----------|
| Stop this change, ask a person | ✓ |
| Stop all work |  |

**Decision:** Stop this change, carry on with other work if possible, report to the person or planner with rule, attempts and the exact allow command

### Turning off a built-in rule

| Option | Selected |
|--------|----------|
| Yes, down to advice | ✓ |
| No, exceptions only |  |

**Decision:** A person can lower it to advice with reason and id, saved in the repository; never for a business rule

### Agent-prepared exceptions

| Option | Selected |
|--------|----------|
| Yes, as a draft | ✓ |
| No, the person writes it |  |

**Decision:** Agent may send a draft that allows nothing until a person approves it with one command

### What counts as overruled

| Option | Selected |
|--------|----------|
| Exceptions and ignored advice, apart | ✓ |
| Only a person's exceptions |  |

**Decision:** Two separate counts: person exceptions or lowered rules, and advice committed unchanged

---

## Rule files and approval

### What hand-written rules can check

| Option | Selected |
|--------|----------|
| Banned APIs, imports, linter | ✓ |
| Those plus code patterns |  |
| Linter rules only |  |

**Decision:** Banned symbol, banned import (optionally per folder), required typescript-eslint rule; each names the approved way

### Where shared business rules are found

| Option | Selected |
|--------|----------|
| Local folder in user settings | ✓ |
| Repository names it |  |
| Git address in user settings |  |

**Decision:** Local folder named in user settings; CI passes the folder to the check command; Atlas fetches nothing

### How a person approves a draft

| Option | Selected |
|--------|----------|
| CLI command with preview | ✓ |
| Merging the pull request |  |

**Decision:** CLI command with preview and typed id, as for the profile; hand edits with approval lines also allowed; goes through a pull request

### Proof of approval in CI

| Option | Selected |
|--------|----------|
| Approval present, listed for review | ✓ |
| Also require a GitHub review |  |
| Also require a signed commit |  |

**Decision:** CI fails if approval is missing or older than the content and lists new approvals, profile changes and exceptions first; the reviewer is the safeguard

---

## Changes made another way

### A break already written by a shell command

| Option | Selected |
|--------|----------|
| Tell the agent to fix it | ✓ |
| Offer the exact undo |  |

**Decision:** Same message as a block; the agent corrects it; Atlas never reverts files

### An open break at Stop

| Option | Selected |
|--------|----------|
| Hold once, then let it end | ✓ |
| Hold until fixed |  |
| Never hold |  |

**Decision:** Hold once with all breaks in one message; on the second Stop escalate and let the session end

### A person's edit made while the agent works

| Option | Selected |
|--------|----------|
| Nobody until commit | ✓ |
| The agent, for any change |  |

**Decision:** Not held against the agent; judged at commit and in CI

---

## Block message

### Several breaks in one edit

| Option | Selected |
|--------|----------|
| All breaks, approved way first | ✓ |
| The most important break only |  |

**Decision:** List every new break, approved way first; cut with a count when too long

### How much documentation text to quote

| Option | Selected |
|--------|----------|
| Facts and a link, short quote | ✓ |
| A full paragraph |  |

**Decision:** Facts, a link and at most the one-line deprecation note

---

## Codex setup

### How the Codex hooks are set up

| Option | Selected |
|--------|----------|
| init adds them, status shows it | ✓ |
| Only on request |  |

**Decision:** init writes them at user level; status shows "not seen yet" until the first call

### Which moments the Codex hooks cover

| Option | Selected |
|--------|----------|
| Yes, where Codex supports it | ✓ |
| Only before file edits |  |

**Decision:** The same as Claude Code where Codex supports it; gaps documented

---

## Protected files

### Which files are protected

| Option | Selected |
|--------|----------|
| Everything that steers Atlas | ✓ |
| The whole okf folder |  |

**Decision:** Rules, profile, exceptions and checklists

### A person asks the agent to change an approved rule

| Option | Selected |
|--------|----------|
| Always a draft first | ✓ |
| Typos may pass |  |

**Decision:** Always a draft first, typos included

---

## Built-in rules and upgrades

### Where built-in rules live

| Option | Selected |
|--------|----------|
| In the Atlas package | ✓ |
| Written into each repository |  |

**Decision:** In the Atlas package, with only Atlas's own wording

### When blocking begins after an upgrade

| Option | Selected |
|--------|----------|
| At once, with a notice | ✓ |
| After confirming again |  |

**Decision:** At once, with a notice in the first session

---

## Command names

### Naming, given that "allow" is taken

| Option | Selected |
|--------|----------|
| Group under 'rules' | ✓ |
| Rename the old allow |  |

**Decision:** Grouped under "rules", plus "check"; "allow" keeps its meaning

---

## Asking first

### What a "how" answer contains

| Option | Selected |
|--------|----------|
| Rules that apply, then facts | ✓ |
| Only blocking rules |  |

**Decision:** Requirements, exceptions, then optional advice; unchecked rules named

### Older problems in a "check" answer

| Option | Selected |
|--------|----------|
| Count them, list on request | ✓ |
| List everything |  |

**Decision:** One count, listed on request

---

## Proof on gsd-core

### How it is proven on gsd-core

| Option | Selected |
|--------|----------|
| Temporary clone, then a person tries it | ✓ |
| Sample repositories only |  |

**Decision:** Sample tests, a fresh temporary clone, then a hands-on check by a person

### Use on gsd-atlas itself

| Option | Selected |
|--------|----------|
| Yes, CI check not required yet | ✓ |
| Yes, as a required check |  |
| Not in this phase |  |

**Decision:** Runs on pull requests; not a required check yet

---

## Documentation

Added in free text while choosing further areas: write all documentation updates with the installed Diátaxis skill. The skill found is `writing-docs-with-diataxis`.

---

## Gap planning after the first verification

**Date:** 2026-12-24

### Deprecated API whose note names a JavaScript built-in

| Option | Selected |
|--------|----------|
| Block these too | ✓ |
| Keep advising |  |

**Decision:** A JavaScript built-in counts as a replacement; only new uses block

### Globals that browsers also have

| Option | Selected |
|--------|----------|
| Block only in Node code | ✓ |
| Block everywhere |  |
| Only advise |  |

**Decision:** Block when the same file also loads a Node module; advice in any other file

### APIs that Node removed before the project's range

| Option | Selected |
|--------|----------|
| Block them, reading some older Node lines | ✓ |
| Keep as known limit |  |

**Decision:** A new use blocks; Atlas downloads some older lines to know them

### `import.meta.main`, `dirname` and `filename`, which no browser has

| Option | Selected |
|--------|----------|
| Block in every file | ✓ |
| Block only in files that load a Node module |  |

**Decision:** Block in every file; `import.meta.resolve` stays under the rule for browser globals

### When the phase is done, after six verifications

| Option | Selected |
|--------|----------|
| Fix both findings, then set a bar | ✓ |
| Fix until nothing is found |  |
| Fix only the wrong block |  |

**Decision:** Fix `node:inspector/promises` and the wrongly blocked TypeScript type names. After that a rare miss is a documented limit; wrong blocks, misses in commonly used APIs and failures of a route still hold the phase open

### The import of a whole experimental module that has stable members

| Option | Selected |
|--------|----------|
| Allow it if the file uses only stable members | ✓ |
| Keep blocking it |  |
| Only advise |  |

**Decision:** It passes when the file visibly uses only stable members, and blocks as before otherwise

### A use that a test in the same file may or may not protect

| Option | Selected |
|--------|----------|
| One test for exactly this API makes its unproven uses advice | ✓ |
| Keep the detailed rules on which test reaches which use |  |
| Block unless a published form proves the use |  |

**Decision:** One test in the file is enough for advice; without one every use blocks

### Rules that are the same for every SDK

Raised by the project owner during the work, not as a question with options: the many conditions about Node must be consistent for later SDKs, and the same thing must not be done repeatedly in different ways.

**Decision:** One rule logic for all SDKs; an SDK gives facts and a description

### A check of the version that may or may not protect a use

| Option | Selected |
|--------|----------|
| The same rule as for tests of an API, when the number is high enough | ✓ |
| Follow checking functions, class members and other exits more closely |  |
| Keep blocking unless the check stands directly around or before the use |  |

**Decision:** One comparison with a high enough number is enough for advice

### An API that is experimental on an older line and stable on a newer one

| Option | Selected |
|--------|----------|
| Advice when the newest line calls it stable | ✓ |
| Follow the pages of the project's own lines strictly |  |

**Decision:** Advice, as a general rule for every SDK

### Loads that Atlas does not see

| Option | Selected |
|--------|----------|
| Judge `createRequire`, un-awaited `import()` and `import().then()` now | ✓ |
| Name the limit on the page and do it later |  |

**Decision:** They are judged in this phase

### Two checks of the version that block since plan 05-66

| Option | Selected |
|--------|----------|
| Fix both before the phase ends | ✓ |
| Leave them as limits |  |

**Decision:** Both are fixed, followed by the full suite and a new verification

---

## To-dos reviewed

Four matched by keyword; none was added to the phase.

## Claude's Discretion

None was given. Open technical points are listed in CONTEXT.md under "Left to research and planning".

## Deferred Ideas

None was raised. Options turned down that could return later are listed in CONTEXT.md.
