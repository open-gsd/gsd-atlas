# ADR: Check the Code Map's answers against past commits

- **Status:** Proposed (2026-12-25). Atlas is alpha; this record is an open proposal.
- **Issue:** [#60](https://github.com/open-gsd/gsd-atlas/issues/60)
- **Part of:** [30-atlas-module-map](30-atlas-module-map.md)
- **Built on:** [PRD](../PRD.md) sections 4.4, 4.5, 13 and 14.2; [34](34-code-map-routing.md); [55](55-measure-wrong-blocks-by-replay.md)
- **Checked against:** `main` at 28fce20f

## Context

[34](34-code-map-routing.md) gives the Code Map a call, `touch`, that says what a change touches: dependents, affected tests, files that tend to change together. Two back-ends, the alpha's indexer and codegraph, are to be compared on it. The planned reference for that comparison is the TypeScript compiler. A compiler knows who refers to a name. It does not know that a test, a fixture or a second table has to change as well.

Issue 60 proposes a question whose answers nobody has to write: take a past commit, show its change to one file, and ask which other existing files have to change with it. The commit holds the answer. The author tried it with agents on 16 cases from gsd-core. "Who uses this?" was answered in full with text search alone, so it could not tell the tools apart. "What else must change?" left misses: 17 or 18 of 21 files were found, whichever tool was at hand. The author names the limits: few cases, one run each, and a graph that could not read most of the code. It was no test of Atlas.

The author then published the 16 cases. They were checked for this record against gsd-core's public history, and the eight "who uses this?" cases were put to Atlas 0.1.0-alpha.1:

| Checked | Result |
| --- | --- |
| Do decision 3 and the author's two lists give the same other files? | yes, for 8 of 8 commits |
| What those other files are | 95 files: 26 code, 51 JSON, 17 Markdown, 1 workflow file. One commit alone brings 47 JSON files |
| Are generated files marked for git in gsd-core? | no; they say so in their first lines only |
| "Who uses this?", files found by `refs` | 26 of 34, none named wrongly. Some answers say that another compiler was used, none that files are missing |

Text search had found all 34. The missed files that were read by hand use the name through a variable that holds the module (`hostIntegration.PROTOCOL_VERSION`). The clone had no installed packages, so the compiler could help less than in a working checkout.

So "who uses this?" does not tell good tools apart, but it does show when a map falls behind a search. And a compiler as the only reference cannot show it where the compiler does not follow such a name either.

## Decision

1. **Three questions, kept apart.**
   - *Does the Code Map name the right files?* No model takes part. The same cases give the same numbers, and many cases cost little. This record is about it.
   - *Does the map fall behind a plain search?* For "who uses this name?" the import lines hold the answer. This is a floor and no comparison: decision 9.
   - *Does an agent build better with Atlas?* That is the new evaluation the team still has to design (PRD section 13). It can use the same cases; this record only makes sure that it can.
2. **One module, Commit Cases,** with two entry points:

   ```ts
   interface CommitCases {
     /** Make cases from past commits: a random choice, or commits that somebody names. */
     draw(request: { repo: Resolved; commits: Choice | readonly string[] }): Promise<Drawn>;
     /** Put each case to every answerer and say what each one found. */
     compare(drawn: Drawn, answerers: Readonly<Record<string, Answerer>>): Promise<Report>;
   }
   /** The other existing files that have to change with this change, the likeliest first. */
   type Answerer = (question: Question) => Promise<readonly string[]>;
   /** `until` is a commit id, so the same choice gives the same cases later too. */
   type Choice = { until: string; since?: string; maxCodeFiles: number; count: number; seed: number };
   ```

   Named commits make other people's cases usable: the published ones here, and later the same cases for agents.

3. **What a case is.** A commit that is not a merge, against its first parent, that edits at least two existing code files and no more than `maxCodeFiles`. Only code files count for this limit, so a commit with many data files is not lost.
   - **Taken out first:** lock files, change logs and generated files. A generated file is one that git marks as such, or that says so in its first lines, since a repository need not mark any. The report lists every file taken out for this reason, so that a person can see a wrong one. A file whose code is the same after the change, apart from space and line breaks, does not count as edited. A rename counts under its old path.
   - **The start** is the code file with the most changed lines that is not a test; equal ones go by path. It is not drawn at random, so everybody who reads the commit gets the same question.
   - **The question** holds the repository at the parent commit and the change to the start.
   - **The key** is every other edited file that was there before, in two parts: code files, and all others such as documents and data. One commit gives one case, so that a large commit does not count many times.
4. **An answerer never sees the key.** `Question` holds neither the commit's id, its message nor its other files. History that an answerer uses, such as which files changed together, ends at the parent commit. The issue's cases gave the agent the commit's title; here it is left out, because `touch` takes none and a title can name the answer. The author skipped commits whose title did so.
   The repository of a question is a copy that holds no later commit, because an answerer that runs git could read the answer there.
5. **The answerers:** `touch` over the alpha back-end, `touch` over codegraph, "files that changed together before" alone, and a plain text search for the file's name and its exported names. The last two are the bar: a graph that does no better than them on this question adds nothing to it. For this, `touch` is asked without its files that change together; otherwise the bar would be inside what it measures.

   `touch` answers in sections and in no order of likelihood. One written rule turns its answer into a list, the same for both back-ends: files that use the start directly come first, then affected tests, then the others by their distance, and ties go by the number of uses and then by path. The text search orders by the number of matches. The rule and the depth are fixed before the first number is read, and the report states them.
6. **What the report says,** for each answerer:
   - the share of the key's **code files** among the first 5, 10 and 20 it names, as a mean over the cases with a 95% interval. The other part of the key is reported beside it and never mixed in: nearly three quarters of the files in the published cases are no code, and one commit could decide the result;
   - how many files it named, and how many of them were not in the commit;
   - the same, apart for tests, for files that name the start and for all others, and for `touch` apart for each section, since back-ends are chosen for each kind of question. Files that name the start are what a text search finds by its nature, so a result on them alone says nothing for or against a graph;
   - for each two answerers, in how many cases one found more than the other;
   - cases that it could not answer, with the reason, counted as nothing found.

   A named file that is not in the commit is called "not in the commit", never "wrong": the commit may have forgotten it.
7. **Evidence, never a gate.** The report goes to the team beside the comparison of the back-ends. It changes no routing and fails no check. Which back-end answers what stays the team's decision (EVAL-01).
8. **Nothing of the repository is run,** and the working tree of the user is not touched. The history of a private repository stays on the machine, and only the outcome is reported.

9. **The floor: "who uses this name?".** For an exported name, the files that import it are read from the import and `require` lines, also where the name is taken from a variable that holds the module. A small script does it for many names of a recorded commit, and the eight published cases check the script. `refs` of each back-end has to name every one of these files, or its answer has to say that places may be missing. A missed file is listed with the way it takes the name, because that is what somebody can repair. It is a second reference beside the compiler in the comparison of the back-ends (EVAL-01), and no part of Commit Cases: nothing is hidden, drawn or ranked.

   Like every number here it is evidence and no gate. The repair itself is work on the map (MAP-19), with tests of its own.

## Design of the modules

- **The seam is `Answerer`.** It is a real one: four adapters from the first day, and an agent session can be a fifth. Commit Cases knows neither the Code Map nor codegraph. Tests give it a list of files and check the drawing, the hiding of the key and the arithmetic without an index.
- **Walking past commits belongs to the Source Tree.** History answers need it (HIST-04), Replay ([55](55-measure-wrong-blocks-by-replay.md)) needs it, and this needs it. It is written once: the commits that are not merges, each with the blobs before and after. Commit Cases and Replay then differ in what they ask about a commit, and share no more than that. Their intervals differ too: Replay has a share of blocks, this has a mean over cases, for which the cases are drawn again and again with the seed (bootstrap).
- **The Code Map at a past commit.** Neither back-end is asked for one today. The cases are put in the order of the history to one scratch repository outside the user's checkout. It fetches only the parent of the next case and moves there, so it holds no later commit, and a back-end only catches up on the difference. Commit Cases owns that repository. Its checkout runs with hooks and filter drivers off, because both could run code of the repository. What that costs for codegraph is not known and is measured with the first cases.
- **It is a tool of the team, not a command of `gsd-atlas`.** It lives under `scripts/` and ships to nobody. It takes over nothing from the retired evaluation.
- **The floor stays outside.** Its question is a name and not a change, its key is in the open, and one missed file is already a finding. Inside Commit Cases it would add a second kind of question and a second report that no caller uses together with the first.
- **Known cases test the drawing.** The eight commits with the author's lists are a fixed test of `draw`: both lists together have to equal the key plus the files taken out. That test was written by somebody else, which none of ours can be.
- **Deletion test.** Without the module each comparison would draw its own commits, hide its own key and count in its own way, and two back-ends would be compared on numbers that do not mean the same.

## Alternatives considered

- **The TypeScript compiler as the only reference.** It stays the reference for definitions, references and calls. It cannot say which tests or tables belong to a change, and it favours the back-end that is closest to it.
- **Agents answer the cases, as in the issue.** It measures what matters in the end. It costs tokens for every case and run, differs from run to run, and mixes the search habits of the agent with the answer of the map. It comes second, when the map's own answers are known.
- **Cases written by hand.** Better keys, but few, and written by those who built the tool.
- **The author's narrower key** (tests, and code that names the start). It is easier to read and leaves out edits made by the way. But its second half is chosen by a text search, so a text search would be measured against itself. It is kept as a part of the report, not as the key.
- **A random start.** It asks more varied questions, also from a small edit to a large one. Two people would then get different questions from one commit, and published cases could not be compared.
- **An option of Replay.** Replay judges a commit by rules and needs readers. This has the answer in the commit and needs none. One module for both would have an interface with two halves that no caller uses together.

## Limits

- The key is what a commit did change. It misses what was forgotten, and holds files that changed by the way.
- Projects whose commits are squashed or mixed give poor keys. The report names the repository and the share of commits that made a case.
- The start is always the largest edit. How the map answers from a small one is not measured.
- The first lines of a file are a weak sign that it is generated. The list in the report is there to be read.
- It says nothing on new files, on whether an edit was right, or on whether an agent would have used the answer.
- "Files that changed together before" is part of `touch` in [34](34-code-map-routing.md) and is planned for later (COCH-01). It is measured here on its own, which shows whether it is worth bringing forward.

## Open questions for the Open GSD team

1. Which repositories, beside gsd-core and this one, are cases drawn from? The PRD names the private Apple validation app for the comparison of the back-ends; its Swift half comes in Phase 9, and only the outcome could be reported here.
2. Does the evaluation with agents (PRD section 13) use these cases, and may they carry the commit's title there? If so, commits whose title names a file of the key are left out, as the author did.

## First step

The eight published commits first: `draw` has to reach the author's lists. Then twenty drawn cases from gsd-core up to a recorded commit, with no answerer yet. A person reads all twenty keys and the list of files taken out. If they are poor, the definition of a case is changed before any number is reported. The text search and co-change can answer next; `touch` follows once both back-ends serve it. The floor needs neither `touch` nor codegraph and can run as soon as its script exists. The roadmap has the work in Phase 6 (EVAL-05, and EVAL-01 for the floor), beside the comparison of the back-ends.

Sources: issue 60 and the cases its author published there on 2026-12-26; PRD sections 4.4, 4.5, 13 and 14.2; [34](34-code-map-routing.md); `.planning/REQUIREMENTS.md` (EVAL-01, EVAL-04, HIST-04, COCH-01).
