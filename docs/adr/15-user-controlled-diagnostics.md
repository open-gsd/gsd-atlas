# ADR: User‑controlled diagnostics, ratings and defect forensics

- **Status:** Proposed (was Accepted until 2026-12-19; see the amendment at the end)
- **Issue:** [#15](https://github.com/open-gsd/gsd-atlas/issues/15)
- **Ratified:** 2026-10-18
- **DESIGN.md:** A16, A52
- **Supersedes:** the opt‑in `gsd-atlas report` idea in the product‑boundary ADR (review finding P‑3)
- **Amended:** 2026-12-21, opt‑in usage counts to the Open GSD team (decision 10). This is the Open GSD team's chosen direction and, like the rest of this record, still a proposal.

## Context
gsd‑atlas is privacy‑first: nothing about how it is used leaves the machine unless a person opts in. Without that, the team is blind to whether it works for anyone but its authors: which budgets fail on real machines, which features help, which annoy. The goal is real feedback without collecting anything the user hasn't read and approved.

## Decision
1. **No telemetry by default.** Diagnostics are a report the user builds, reads and submits; disabled by default. The only automatic channel is the opt‑in usage counts in decision 10, also off by default.
2. **Consent per data type.** Fields are grouped into data types: Report header, Platform, Agent setup, Languages and index quality, Scale profile, Performance, Reliability, Agent behaviour, Ratings, Notes. A published catalog documents each type: its fields with examples, a full explanation of how it helps the project, and what it can't reveal.
   - Enabling walks through each type, showing the real values from the user's machine.
   - Every type starts denied; the user approves, denies or sets "ask each time" per type.
   - A new type, or a new field in an approved type, stays off until the user re‑approves it.
3. **Never collected:** source, paths, file/symbol/repo/branch names, remotes, commit hashes, doc or ADR text, prompts, transcripts, environment, usernames, hostnames, IPs. Sizes and counts are bucketed.
4. **Ratings ↑ ↔ ↓:** worked, meh (worked but not impressed), didn't work. They apply to a session, a feature or the last answer (tool, outcome code and latency bucket only). Ratings come only from the user; agents can suggest but never submit.
5. **Submission as GitHub issues** under the user's own account: via the user's `gh` CLI or a pre‑filled issue page. gsd‑atlas never holds a GitHub token. The flow states up front that issues in a public repo are public.
6. **Automatic submission** is a separate opt‑in (weekly or monthly). It sends approved types only, never Notes or ask‑each‑time types, keeps a local copy of each report, and is visible in `status` and the session brief.
7. **Repo‑side intake bot** (GitHub Actions, default token only):
   - validates reports against the catalog;
   - redacts non‑catalog content;
   - records valid reports without issue numbers or authors;
   - routes budget breaches, crash signatures and ↓ ratings to labelled issues;
   - posts a weekly roll‑up;
   - closes processed issues;
   - honours `/withdraw`.
8. **Only user‑level config** can enable diagnostics or auto‑submit (trust‑boundaries ADR).
9. **Defect forensics (`gsd-atlas bug`).**
   - **Flight recorder:** a capped, local‑only ring buffer of recent events per tenant (tool calls with argument shapes, outcomes, index and maintenance events, hook decisions, errors, crash stacks inside gsd‑atlas).
   - **Capture:** `gsd-atlas bug` collects the problem statement, versions and effective config, store and host health, a flight‑recorder excerpt, the failing answer with `explain`, and an optional minimal repro.
   - **Approval:** each forensic data type is approved by the user, with names and paths **hashed** by default (redacted or raw on explicit choice).
   - **Destination:** a public issue using the repo's bug form, a private security report, or a local bundle.
   - **Intake:** the workflow validates, routes, deduplicates by signature, asks for missing details, and never auto‑closes a defect.
10. **Opt‑in usage counts to the Open GSD team.** An anonymous channel for how Atlas itself is used, so the team can improve Atlas as a product. It carries nothing about the code or apps people build with Atlas.
   - **Off by default, opt‑in only.** The installer asks once: "Would you be willing to provide…", followed by the exact list below, and says the counts are used only to improve Atlas and are never sold or shared. "No" is the default. Installs that never show the installer (MCP‑only, `npx`) stay off. `gsd-atlas telemetry on|off|show` changes or shows the choice at any time.
   - **Only a person can opt in,** through user‑level config or the CLI (decision 8). An agent, an MCP tool or repo config never can. Always off when `CI` is set, when `DO_NOT_TRACK=1`, or when `ATLAS_TELEMETRY=0`.
   - **What is counted, weekly, with sizes and times as ranges:** Atlas version; OS and CPU type; Node.js major version; agent tools connected; languages and SDK sets indexed; repository size; uses of each Atlas tool; answer time per tool; errors by error code; Atlas rule findings raised, followed and overruled.
   - **Never sent:** everything in decision 3, plus error messages, stack traces, rule text, and any install, machine or user ID. There is no ID of any kind.
   - **The list is published** in this repository and printed by `gsd-atlas telemetry show`. Adding a count needs a public issue with a reason and a new opt‑in from each user, as for the catalog.
   - **Local copy first.** Each weekly report is written as readable JSON before it is sent, and kept.
   - **Transport and storage:** OTLP over HTTP to an OpenTelemetry Collector on a small VM hosted by a member of the project. The collector drops anything not on the list and keeps no IP addresses or access logs. Raw daily files are deleted after 30 days at most; only totals are published. The aggregation code is public.
   - **Dependencies follow the same answer.** Telemetry and update checks in libraries Atlas runs (for example codegraph's, which are on by default upstream) are switched off unless the user opted in.

## Consequences
- The team gets real‑world budget, platform and satisfaction data with explicit consent for every value.
- Reports are public and tied to a GitHub account; users who don't want that simply don't enable it. The opt‑in usage counts (decision 10) are the only anonymous channel; they need a small collector server, and running it is a promise the team has to keep in public.
- The catalog becomes a maintained, versioned artifact; adding a field needs a catalog bump and a documented reason.
- Volume will be low; the data guides priorities, it doesn't replace the evals.

## Alternatives considered
- **Conventional opt‑out telemetry:** violates the privacy stance.
- **Opt‑in telemetry to a hosted endpoint:** adopted only in the narrow form of decision 10 (one short published list, no ID, totals only). Hosted analytics products (PostHog, Sentry and similar) are rejected: they collect per‑person data by default, need heavy stacks, and several carry licence terms outside OSI open source.
- **Free‑form bug reports only:** no consistent data to aggregate; no way to check budgets across machines.
- **Thumbs up/down only:** loses the most useful signal, "it worked but wasn't better" (↔).

## Amendment 2026-12-19: status is Proposed

Atlas is alpha. The Open GSD team said on 2026-12-18 that its ADRs and PRD "are not set yet" and that marking them Accepted "is incorrect and overzealous". This record's status is therefore Proposed: it is an open proposal under review, and its earlier ratification is kept here only as history.
