---
quick_id: 261225-wjd
type: execute
autonomous: true
---

# Fix the two faults the trial beside gsd-core found

<objective>
Four edit hooks at once are answered as quickly as one, and a worktree folder deleted without git no longer stops live indexing of the other worktrees. Both faults come from the trial of 0.1.0-alpha.1 (quick task 261225-u6p, pull request 64).
</objective>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: A request does not hold a Governor slot while it waits for work that needs one</name>
  <behavior>
    - As many edit hooks at once as the Governor has slots, and twice as many, are all answered without the freshness wait running out.
    - The same holds for every other request that asks for fresh paths (`fresh` of `code_find`, `code_refs`, `code_impact`, `ask how`).
    - The Governor's limit on running jobs still holds, and a full queue still answers busy.
  </behavior>
  <action>
    Cause: `held` in `src/host/host.ts` keeps a slot while the request waits up to 2,000 ms for a freshness pass, and that pass asks the Governor for a slot of its own. With concurrency 4, four such requests take every slot. Prove it first with a failing test at the Host, with the real Governor and a clock the test controls.
    The rule to build: whoever waits for Indexer work holds no slot meanwhile. Follow the rule that `admitted` already states for builds. Do not raise the concurrency, the wait or the hook's timeout: that only moves the number.
  </action>
  <verify>The new tests fail before the change and pass after it; the module tests of host, governor, indexer, tenant and query pass.</verify>
</task>

<task type="auto" tdd="true">
  <name>Task 2: One missing worktree does not stop the others</name>
  <behavior>
    - A built worktree is deleted with rm -rf while no host runs, locked or not. The next host watches and reconciles the remaining ones, and finds a new file there.
    - A start that fails for another reason is told in the answers and in `status`. An answer that may be out of date never looks complete.
    - Atlas prunes, unlocks and deletes no worktree.
  </behavior>
  <action>
    Cause: `beginIndexing` in `src/tenant/create.ts` leaves out only bare entries, while `eligibleWorktrees` in `src/indexer/worktrees.ts` also leaves out prunable ones, and `start` throws `unknown_worktree` before it covers any. Prove it first with a failing test over a real temporary repository.
    One place decides which worktrees are eligible, and both callers use it. A worktree that disappears between the listing and the start is passed over, and the others start. Use an existing `degraded` code for a failed start if one says the truth; a new code needs the user documentation and `scripts/docs-reference.test.ts`.
  </action>
  <verify>The new tests fail before the change and pass after it; the module tests pass.</verify>
</task>

</tasks>

<verification>
The trial's smallest cases again, with the built CLI: 1, 3, 4 and 8 edit hooks at once in a three-file repository, and the deleted worktree, locked and unlocked. Then lint, typecheck, schema check, `scripts/docs-reference.test.ts` and the full suite once.
</verification>

<out_of_scope>
The effort for unused worktrees, forgetting old file lists and storing compiler answers once (issue 65). The callers that lists leave out.
</out_of_scope>
