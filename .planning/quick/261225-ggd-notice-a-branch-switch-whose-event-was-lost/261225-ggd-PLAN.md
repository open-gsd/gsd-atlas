---
phase: quick-261225-ggd
plan: 01
type: execute
wave: 1
depends_on: []
files_modified:
  - src/indexer/parcel-source.ts
  - src/indexer/parcel-source.test.ts
  - src/indexer/indexer.ts
  - src/indexer/freshness.test.ts
autonomous: true
must_haves:
  truths:
    - "A switched branch or an added worktree is noticed from any batch of the git directory's watch, also when the watcher lost its own event."
    - "One change of HEAD is reported once."
    - "The regular check of every covered worktree also runs in a host that built the index itself."
---

<objective>
@parcel/watcher 2.6.0 loses an event that arrives while it hands over an earlier batch: `Watcher::triggerCallbacks` copies the list and clears it under two separate locks (its issues 265 and 272, fix not released). After `git checkout -b` the event for `index` can be handed over while the one for `HEAD` is lost. That failed one CI job (run 51799347927, Linux, Node 24). For a user the code map then keeps the old branch name until the next regular check, and `attach` in `src/indexer/indexer.ts` never starts that check after a first build.
</objective>

<tasks>
<task type="auto" tdd="true">
  <name>Task 1: Look at HEAD with every batch</name>
  <files>src/indexer/parcel-source.ts, src/indexer/parcel-source.test.ts</files>
  <action>
    1. With every batch of the git directory's watch, read the HEAD files and the names of the linked worktrees and report what changed since the last look. The first look is taken before the watch starts. Look once more after the watch on `worktrees/` was renewed.
    2. A HEAD seen before is reported when its text changes, once. A HEAD that cannot be read for a moment does not make a later change go unseen.
    3. Deterministic tests with the scripted watcher. The test that failed in CI stays as it is: no longer wait, no retry, no skip.
  </action>
  <verify><automated>node --test src/indexer/parcel-source.test.ts src/indexer/freshness.test.ts src/indexer/worktree.test.ts</automated></verify>
  <done>The new tests fail on the old code and pass on the new.</done>
</task>
<task type="auto" tdd="true">
  <name>Task 2: Start the regular check after a first build</name>
  <files>src/indexer/indexer.ts, src/indexer/freshness.test.ts</files>
  <action>`attach` of a worktree arms the same timer as `start`. One timer only, ended by a stop.</action>
  <verify><automated>node --test "src/indexer/**/*.test.ts" && npm run lint && npm run typecheck && npm run schema:check</automated></verify>
  <done>With a test clock the check runs after build and attach.</done>
</task>
</tasks>
