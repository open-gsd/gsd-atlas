# ADR: Measure wrong blocks by replaying past commits

- **Status:** Proposed (2026-12-25). Atlas is alpha; this record is an open proposal.
- **Issue:** [#55](https://github.com/open-gsd/gsd-atlas/issues/55)
- **Part of:** [30-atlas-module-map](30-atlas-module-map.md)
- **Built on:** [PRD](../PRD.md) sections 4.7, 12 and 13; [32](32-rulebook-and-rule-lifecycle.md); [37](37-self-improvement-and-autonomy.md)
- **Checked against:** `main` at 3957e0f7

## Context

Since Phase 5, Atlas blocks changes that break a rule. The PRD counts dismissed findings (section 12, measure 6) to learn that a rule is wrong. That count misses the wrong blocks that nobody dismisses: an agent told to use another way mostly just does so. The Improver would then propose a review only for rules that people overrule ([37](37-self-improvement-and-autonomy.md) decision 3).

Issue 55 proposes to measure it: ask a rule again about past work, draw a random sample of what it blocks, and let two readers judge each block without seeing each other's answers. It suggests commits, not recorded sessions, for Atlas.

The judgement this needs exists. `runCheck` (`src/host/check.ts`) turns two lists of blobs into file changes and hands them to `judgeChanges`, and needs no checkout. What is missing is walking the history, the sample, the readers' answers and the arithmetic.

## Decision

1. **One module, Replay,** with two entry points:

   ```ts
   interface Replay {
     /** Judge past commits under today's rules and draw a sample of what they block. */
     draw(request: { repo: Resolved; since?: string; perRule?: number; seed?: number }): Promise<Drawn>;
     /** What the readers' answers say, or what is still missing. */
     report(id: string): Promise<Report>;
   }
   ```

   `draw` writes a folder with one answer sheet for each reader. `report` reads that folder. Recording an answer is filling in a file, so it needs no entry point. The words of the command line are left to the plan.

2. **What is judged.** Each commit that is not a merge, against its first parent, from the newest back to `since`. Blobs are read through the Source Tree. Nothing is checked out and nothing from the repository is run, so rules that need the project's linter are not measured, and the report says so.

3. **Today's rules, facts, exceptions and confirmed profile judge every commit.** The question is how today's rules behave on real changes, not whether an old commit was right in its day. Without a confirmed profile `draw` refuses, since nothing blocks there. Rules about approvals and protected files are left out: they judge who changed a file, which a commit does not tell.

4. **The unit is one rule and one API in one commit.** An agent meets it as one block, however often the use occurs. `draw` takes up to `perRule` of them for each rule at random (30 unless told otherwise). The same seed over the same commits, rules and facts gives the same sample.

5. **Two readers, blind.** Each sheet holds the block as an agent sees it, the change around it, and room for an answer: right, wrong or cannot tell, and for a wrong one a reason from a short closed list (not that API, guarded by a version check, the range does not matter there, the fact is wrong, other). Neither sheet names the other. Once both are complete, `report` writes a third sheet with only the differences, for a person to settle.

6. **Who reads.** A person, or an agent session that a person starts. Atlas starts no model. The report says which kind each reader was, and a difference is always settled by a person.

7. **What the report says,** for each rule:
   - commits judged, and commits or files that could not be judged, with the reason;
   - blocks found and blocks read;
   - the wrong share with a 95% Wilson interval, and `cannot tell` as a number of its own;
   - wrong blocks per 1,000 commits, with the interval carried over;
   - how often the two readers agreed;
   - wrong blocks by reason.

   A rule that blocked nothing is reported as "no block in N commits", never as 0% wrong. Commits from before and after the profile was first confirmed are reported apart, because of the first limit below.

8. **A measure, never a gate.** The report changes no rule and stops no change. A person may act on it with `rules lower` or `rules allow`. The Improver may cite it as evidence. It does not come from the count of dismissed findings, so a proposal need not rest on that count alone.

9. **It stays on the machine.** The sample holds code, so it lives in the user's state folder, not in the repository or in Metrics, and can be deleted by its id. `status` may show the numbers of the last report. None of it joins the opt-in usage counts of [15](15-user-controlled-diagnostics.md) without a decision of the team.

## Design of the modules

- **The seam is `judgeCommit`.** Replay is given a function that says what the rules block in one commit, and knows neither git nor the Rulebook. The Host fills it. Tests fill it with a list, so the sample, the blindness and the arithmetic are tested through `draw` and `report` without a repository.
- **The Host's side shares the comparison of `check`.** Listing two sides, pairing renames and reading texts move out of `runCheck` into one module inside the Host that both callers use. A second copy could judge a commit in another way than CI does, and the numbers would then be about something else.
- **No seam for the source of past work.** Commits are the only source. Recorded sessions would be a second one; the seam is added when somebody builds that, not before.
- **Deletion test.** Without Replay, each caller would have to repeat the seeded sample, the two blind sheets, the settling and the interval. That is the depth it earns.

## Alternatives considered

- **A `--commit` option of `check` and a script for the rest.** Smallest to build. The caller then owns the sample, the blindness and the arithmetic, which are the parts that are easy to get wrong.
- **Record every real block with its code, and judge those later.** It is the only way to see what an agent was really told, also where it worked around the block. It needs code to be stored all the time, for everybody, which Metrics rules out today. It could be a second source later, opt-in.
- **Replay recorded agent sessions,** as the issue's author does. A session names files as they were at that moment, often in worktrees that are gone; the author could replay 30% of the calls. Commits are complete and are there for every repository.

## Limits

- Commits hold what was kept. After Atlas began to block, a wrong block that an agent worked around is in no commit. The commits from before the first confirmation do not have this gap, which is why they are counted apart.
- It finds wrong blocks only, not breaks that a rule missed.
- Today's `engines` range judges old commits, so a repository that raised or lowered its range can show blocks that nobody would have met then. The reasons on the sheets show it.
- Rules whose answer depends on the session, on the linter or on who changed a file are not measured.
- One repository says little about others. A report names no general rate.

## Open questions for the Open GSD team

1. Are two agent sessions enough as readers, or has at least one reader to be a person?
2. Should a rule have been replayed on some repositories before it ships as blocking? This record adds no such gate (PRD section 13).
3. Which repositories may be named in public with their numbers?

## First step

One built-in rule, this repository, up to 30 blocks, both sheets filled in, one report. Only then is the rest built. The roadmap has the work in Phase 8 (MEAS-04), beside the other measures and the draft of the new evaluation. Phase 11 (the Improver) reads the reports as evidence.

Sources: issue 55; PRD sections 4.7, 12 and 13; `src/host/check.ts`, `src/host/rulebook.ts`.

## Amendment 2026-12-25: what "wrong" means, and a check on what both readers agree on (Proposed)

The author of [issue 55](https://github.com/open-gsd/gsd-atlas/issues/55#issuecomment-8081780372) answered the first open question from one run on shell-command guards. Two readers of the same model gave the same answer on 121 of 124 blocks, and no record shows that a person checked the ones they agreed on. For one guard they called 25 of 30 blocks wrong; 7 of those were blocks that the guard makes on purpose, where the command was harmless. The Open GSD team took up both suggestions that came with it. Neither has been tried yet.

1. **The answers are defined on each sheet, above the first block** (decision 5). There are four:
   - **right:** the rule did what it was written to do, and the code has the problem that the rule is there to prevent;
   - **as written, but harmless:** the rule did what it was written to do, and that problem cannot occur in this code;
   - **wrong:** the rule did not do what it was written to do, because it misread the code or rests on a fact that does not hold;
   - **cannot tell.**

   The reasons "not that API", "guarded by a version check" and "the fact is wrong" belong to **wrong**. "The range does not matter there" belongs to **as written, but harmless**. "Other" can go with either.
2. **The report gives two shares** (decision 7): the blocks that are wrong, and those together with the harmless ones. Each has its interval and its number per 1,000 commits. The first says how often a rule misfires, the second how often it stops an agent for nothing. A rule with a high first number needs a repair; one with only a high second number is stricter than it has to be.
3. **Two agent sessions are enough to start with** (decision 6, open question 1). The report names the model of each, and says so when both are the same.
4. **A person also reads blocks on which both agent sessions agreed** (decisions 5 and 6): 5 for each rule, drawn at random with the seed of the sample, or all of them when there are fewer. The third sheet holds them mixed with the differences. It shows no reader's answer and does not say which block is which.
5. **What the person answers counts for that block.** The report says for each rule how many of the agreed blocks the person read and how many they answered differently. The blocks the person did not read keep the readers' answer, so a difference there is a reason to doubt the share, and the report says that beside it. Five blocks can show that the readers share a mistake; they cannot show that they share none.

The first step stays as it is: one built-in rule, this repository, up to 30 blocks. Open questions 2 and 3 stay open.
