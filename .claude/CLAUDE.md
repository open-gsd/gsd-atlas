<!--
For maintainers. Claude Code strips this comment before Claude sees the file.

This file is written by hand. Keep GSD section markers out of it: gsd-core's generate-claude-md leaves a
file with no markers alone, but one marker is enough for it to append all six of its generated sections.
/gsd-profile-user adds a marker if you pick "CLAUDE.md profile section", so pick the global file there.

Keep a line only if Claude would get something wrong without it. Whatever lint, a test or the code already
shows can stay out.
-->

# gsd-atlas

Atlas gives coding agents the SDK facts, rules, code map and memory for a project. When an agent asks, Atlas also compares its work with the rules. It is an alpha. `src/` contains the read-only code map of v0.1. At this time, Atlas does not contain most of the items that the PRD gives.

## Which documents to trust

- `docs/PRD.md` and `docs/adr/` give the direction of Atlas. Before you use a record from before 2026-12-21, look for its 2026-12-21 amendment. `.planning/STATE.md` and `.planning/ROADMAP.md` show the work that the project does at this time.
- The PRD and each ADR are open proposals. Do not identify one of them as "accepted", "settled" or "final". Let only the Open GSD team change the status lines. To change an ADR, add an amendment with its date at its end. Do not change the initial text.
- `docs/DESIGN.md` and the other October design documents came before the PRD that is applicable at this time. Where they do not agree with the PRD, obey the PRD. For example, they tell you "no network", but the PRD lets Atlas use the network.
- Atlas does not send data about its use at this time. The plan is to send opt-in counts, off by default. ADR 15 has the full list of them. For data that is not in that list, a decision of the team is necessary.

## Commands

Node 24.16 or a subsequent version is necessary.

- Install: `npm ci --ignore-scripts`
- Tests of one file: `node --test src/query/query.test.ts`
- Tests of one module: `node --test "src/query/**/*.test.ts"`
- Static checks: `npm run lint && npm run typecheck && npm run schema:check`
- Full suite: `npm test`. It removes `dist/` and makes it again, and the network is necessary. Thus, do not run two of them at the same time in one checkout.

Run the tests for your changes. Then run the static checks and the full suite one time at the end. When a GSD plan gives a `verify` command, run that command as the tests for your changes. Do not do a benchmark unless a person tells you to. Do not run a passed test again on the same code, unless a person tells you to.

If the risk of a change is high, do as many checks as are necessary. A migration of the store is an example.

## Points that are not easy to see

- A new folder below `src/` gets no import-boundary checks until `MODULES` in `eslint.config.js` contains it. `src/lint/boundaries.test.ts` checks the length of that list.
- If lint rejects an import between modules, change the import and not the rule. The boundaries are part of the design.
- `scripts/docs-reference.test.ts` compares `README.md` and the user documents with the code. Run it after you change a command, flag, MCP tool, degraded code or one of those pages.
- The MCP protocol uses `stdout`. Thus, an unwanted write there breaks the client. In the CLI, write through the injected `io`.
- The previous evaluation is not in use, and this is permanent: `docs/eval/`, `corpora/`, and the recall, corpus, size, freshness and precise gate scripts. Do not run it. Do not add to it. Do not use its results as a goal.

## Team rules

- Do not put the name or handle of a person in code, documents, commits or pull requests. Identify decisions as decisions of the Open GSD team.
- Keep SDK content and rule text from Apple or other vendors out of the repository and the npm package. Atlas makes those on the machine of each developer and does not supply them to other persons. The terms of Apple do not let a person supply the documents of Apple to other persons.
- Keep the code, results and data of the private Apple validation app out of this public repository. About a validation, record here only that it passed or that it failed.
- Do not pin Atlas to a version of gsd-core or Warden. The work on the two occurs at the same time, and they connect at published interfaces.
- Do not give a date or a time limit as a success measure or a goal.
- Ask before you add a dependency or change a version that no approved plan includes. Write each version in full, for example `1.2.3`, not as a range.
- Open pull requests as "ready for review", not as "draft". Open an issue only when there is code to write or a decision to make. Do not open issues to make a list of items that are only good to have.

## How to do work here

- Start file changes with a GSD command, to make sure that the plan and the code agree. Use `/gsd-execute-phase` for planned work, `/gsd-quick` for small changes, `/gsd-debug` for bugs and `/gsd-fast` for very small edits. If the person tells you not to use a GSD command, do not use one.
- GSD reads and writes `.planning/`, and manual edits can break it. Change it with GSD, unless a person tells you to edit a file there.
- Do the task that you got. If you see other work that can help, give it in a list at the end. Do not do that work.
