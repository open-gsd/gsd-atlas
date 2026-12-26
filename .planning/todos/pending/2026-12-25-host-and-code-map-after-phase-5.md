---
created: 2026-12-25T20:40:54.000Z
title: Host and code map: work left after Phase 5
area: host
severity: minor
files:
  - src/indexer
  - src/tenant/create.ts
  - src/fact-store/maintain.ts
  - src/host/diff-check.ts
  - src/host/history.ts
---

**Code map**

- A branch switch indexes many files twice: the queue of the watcher and the reconcile run side by side.
- The idle round starts while a sync is still running, and `quick_check` runs in every idle round (2.5 s for a store of 891 MB).
- A reconcile without any change still hashes the whole repository. A batch in an ignored folder lists the whole tree twice.
- A host that is asked to stop waits for a build or a reconcile that a request asked for.
- A file deleted between the listing and the hashing fails the whole sync.
- An `ensureFresh` that is still starting when the Indexer stops takes the writer slot again and keeps it. No production path is known.
- `src/host/history.ts` also takes a writer slot. Nobody has checked it against a start-up.
- `@parcel/watcher` loses events (its issues 265 and 272). HEAD and worktrees are made up for, ordinary files only by the regular check, which does not list worktrees again. Update when a fixed version is out.
- With 300 linked worktrees one look at the git directory takes about 32 ms on Linux. Asking `lstat` first may help.

**Check around shell commands**

- With git older than 2.42 no hash is kept, so in a large repository the check does not finish (Debian 12, Ubuntu 22.04).
- One file that cannot be hashed within 1.5 s keeps every look unfinished. With more than 8,192 uncommitted code files the kept answers probably push each other out.
- Until every uncommitted file is known, a command waits about 1.2 s.
- A fresh clone can say "Not from this session" about a file with mixed line endings that nobody changed.
- Advice is not told after a shell command, only breaks.

**Worktrees**

- When git's index of a worktree is damaged while Atlas already watches it, this is not told reliably: a changed file whose event was missed is named nowhere, `unwatched` stays empty, and by reading the code the answers carry no `stale`. The idle Reconcile ignores the error (`armIdle` in `src/indexer/indexer.ts`). Proved in the review of quick task 261226-0sl; it can be planned with the worktree work of Phase 6 (ADR 65).

**Other**

- "Exceptions to review" is kept in memory only and is gone after a restart. The counts for shadow and grilling have no producer. `lookup()` has no caller in production.
- `init --remove` with `CODEX_HOME` set also removes the entry in `~/.codex`.
- Changed user settings need a restart of the host.
- With the download turned off, `rules refresh` leaves a damaged catalog as it is.
