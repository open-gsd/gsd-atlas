<!--
For maintainers. Claude Code strips this comment before Claude sees the file.

This file is written by hand. Keep GSD section markers out of it: gsd-core's generate-claude-md leaves a
file with no markers alone, but one marker is enough for it to append all six of its generated sections.
/gsd-profile-user adds a marker if you pick "CLAUDE.md profile section", so pick the global file there.

Keep a line only if Claude would get something wrong without it. Whatever lint, a test or the code already
shows can stay out.
-->

# gsd-atlas

Atlas gives coding agents the SDK facts, rules, code map and memory for a project, and holds them to the rules when they ask. It is an alpha. `src/` holds the v0.1 read-only code map, and most of what the PRD describes is not built yet.

## Which documents to trust

- `docs/PRD.md` and `docs/adr/` say where Atlas is going. Before relying on an older record, look for its 2026-12-21 amendment. `.planning/STATE.md` and `.planning/ROADMAP.md` say what is being built now.
- The PRD and every ADR are open proposals. Don't call one accepted, settled or final, and leave the status lines to the Open GSD team. To change an ADR, add a dated amendment at its end and don't rewrite the original text.
- `docs/DESIGN.md` and the other October design docs came before the current PRD. Where they disagree, follow the PRD. For example, they say "no network", but the PRD allows network access.
- Atlas sends no usage data today. The plan is opt-in counts, off by default, with the exact list in ADR 15. Anything beyond that list needs the team's decision.

## Commands

Needs Node 24.16 or newer.

- Install: `npm ci --ignore-scripts`
- Test one file: `node --test src/query/query.test.ts`
- Test one module: `node --test "src/query/**/*.test.ts"`
- Static checks: `npm run lint && npm run typecheck && npm run schema:check`
- Full suite: `npm test`. It deletes and rebuilds `dist/` and needs the network, so don't run two at once in the same checkout.

Run the tests for what you changed, then the static checks and the full suite once at the end. When a GSD plan gives its own verify command, run that one. Don't benchmark or re-run passing tests unless asked. For a risky change, such as a store migration, check as much as you need to.

## Things that are easy to miss

- A new folder under `src/` gets no import-boundary checks until it is added to `MODULES` in `eslint.config.js`. `src/lint/boundaries.test.ts` checks the length of that list.
- If lint rejects an import between modules, change the import and not the rule. The boundaries are part of the design.
- `scripts/docs-reference.test.ts` compares `README.md` and the user docs with the code. Run it after changing a command, flag, MCP tool or degraded code, or any of those pages.
- stdout carries the MCP protocol, so a stray write there breaks the client. In the CLI, write through the injected `io`.
- The old evaluation is retired: `docs/eval/`, `corpora/`, and the recall, corpus, size, freshness and precise gate scripts. Don't run it, extend it or use its results as a target.

## Team rules

- Don't put anyone's name or handle in code, docs, commits or pull requests. Credit decisions to the Open GSD team.
- Keep SDK content and rule text from Apple or other vendors out of the repo and the npm package. Atlas builds those on each developer's own machine and never ships them. Apple's terms forbid redistributing its docs.
- Keep the private Apple validation app's code, results and data out of this public repo. Only the outcome of a validation is reported here.
- Don't pin Atlas to a version of gsd-core or Warden. They are developed in parallel and meet at published interfaces.
- Don't write success measures or goals as dates or time limits.
- Ask before adding a dependency or changing a version that no approved plan covers. Versions are exact, with no ranges.
- Open pull requests ready for review, not as drafts. Open an issue only when there is code to write or a decision to make, not as a wish list.

## How to work here

- Start file changes through a GSD command so the plan and the code stay in step: `/gsd-execute-phase` for planned work, `/gsd-quick` for small changes, `/gsd-debug` for bugs and `/gsd-fast` for trivial edits. Skip this if the person asks you to.
- GSD reads and writes `.planning/`, and hand edits can break it. Change it through GSD unless you're asked to edit a file there.
- Do what was asked. If you notice other work worth doing, list it at the end and leave it alone.
