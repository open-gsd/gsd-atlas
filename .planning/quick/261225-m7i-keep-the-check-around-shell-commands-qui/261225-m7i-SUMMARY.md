---
status: complete
---

# Quick task 261225-m7i: the check around shell commands is quiet without a confirmed profile

## Commits

- 27fa66d6 take no look around shell commands without a confirmed profile
- 063484fb blame no one for commands that ran before a confirmation
- b7f6d306 say that the check is quiet without a confirmed profile
- 7966e776 keep a note for each unwatched command and hold nobody to an unfinished record (review fixes)
- d76ae551 say what stays untold around a profile that comes or goes (review fixes)
- 310dc35c skip an older record only where commands ran unwatched after it (second review)
- 42996710 name the unwatched causes of look_unfinished and which records are skipped (second review)

## What changed

- `src/host/guide.ts`: `looksAt(reading)` gates `before`, `after` and `atStop`. `letThrough` runs in every project. The events of an `action: 'command'` that are not yet decided call `unwatched` when the tree is not looked at.
- `src/host/diff-check.ts`: `DiffCheck.unwatched(repo, session, commandId, moment)` keeps one note for the session, and one under a command's own id from its before event to its after event. A look with a note due names no differing file as another's. Where the note is the current command's own, the rules are listed as `look_unfinished`. The session's note is written anew at every unwatched event. An older record without `/left` counts nothing when the session's note comes after it, is listed as `look_unfinished`, and no later look fills it in.
- User pages, `docs/AGENT-INTEGRATION.md` and ADR 31 (amendment of 2026-12-25, 14 added lines, 0 removed from the record as it was before the branch).

## Changed tests

- The `[true, false]` loop in `src/host/guide.test.ts` is now the confirmed case only; the unconfirmed case is a test of its own.
- The last test of `scripts/protected-files-e2e.test.ts` now expects silence after the command and at Stop, and is renamed.
- Review fixes changed only tests that are new in this branch: "a confirmation between the two events of a command" now expects the `look_unfinished` list; `unwatched` calls in `diff-check.test.ts` take an id and a moment.

## Review findings

- WR-01, WR-02, WR-03, WR-04, IN-03, IN-04, IN-05: done.
- IN-01: not done. Dropping the note under `committed_unread` is a few lines, but the records that are kept in that state would lose the note that stops an older record without `/left` from being counted (WR-02 again). The pages say that no changed file is named during that time. Read from the code, not probed.
- IN-02, IN-06: left alone as told.
- Second review, WR-01: the skip of an unfinished record was too wide and dropped breaks of commands that ran wholly under the confirmed profile. Done, with a test for each of its two cases, both seen failing first. IN-01 of both reviews is gone with it. IN-04 done.
- Second review, IN-02 and IN-03: left. A command that spans a time without a profile can be held for a file of another command, and an unwatched command that ends late silences the naming of foreign files once more.

## Tested

- `node --test "src/host/**/*.test.ts"`: 666 of 666 before the second review. After it 667 of 668 beside other suites; `verdict-metrics.test.ts`, which held the failure, passes alone, 24 of 24.
- `diff-check-e2e` 10 of 10, `protected-files-e2e` 9 of 9 and `verdict-parity` 11 of 11, each run alone after the second review. Beside other suites on a loaded machine some of their looks passed the 1.5 s limit and four tests failed.
- The five e2e and parity files of the plan, run on their own: 43 of 43. In the first round, beside other suites, "the approved rule stays in force while a draft waits" failed once with `look_unfinished` (the 1.5 s limit of a look).
- `docs-reference`, `adr` and `adr-citations-check`: 133 of 133.
- `npm run lint`, `npm run typecheck`, `npm run schema:check`: exit 0.
- Failed before their review fix: in `diff-check.test.ts` the command that began unwatched, both cases of a command still running, the command's own note taken away, the unfinished record, and the record that is not filled in; in `guide.test.ts` the confirmation between two events, the two commands, and the event after an edit.
- Passed before the fix, so they guard behaviour: the session's note written once, and the profile lost while a command ran. Each was checked by undoing its line: it failed. The "not filled in" test was rewritten after the fix (its first form used Stop, which fills nothing in) and checked the same way.
- From the first round: "edits that Atlas let pass while nothing was confirmed" and the two "open break is kept" tests passed once Task 1 was in.

## Not tested, or worth knowing

- The full suite ran before the second review only; CI runs it on the pull request. No live Claude Code or Codex session.
- WR-03 is tested through a confirmation between a command's two events, not through `git switch` or `git stash pop` themselves.
- A command with no after event (refused or interrupted) leaves its own note behind. It is never due, but it counts against the session's snapshot limit, so many of them can push out older records, the session's note among them. The next unwatched event writes that note again. Not tested.
