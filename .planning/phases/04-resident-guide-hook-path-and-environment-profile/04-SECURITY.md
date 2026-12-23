---
phase: "4"
slug: "resident-guide-hook-path-and-environment-profile"
status: verified
# threats_open = count of OPEN threats at or above workflow.security_block_on severity (the blocking gate)
threats_open: 0
asvs_level: 1
created: "2026-12-22"
---

# Phase 4 — Security

> Per-phase security contract: threat register, accepted risks, and audit trail.

---

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| Local client to resident host socket | CLI, MCP shim and command hooks, with the client token | requests, answers, repository text |
| Claude Code to the hook port | `http` hook on 127.0.0.1, with the hook token | proposed edits, verdicts |
| Repository to Atlas | files read as data | untrusted text, package facts |
| `gsd-atlas init` to the person's settings | user-scope agent configuration | hook entries, hook token |
| npm registry to the package | exact pins, no install scripts | third-party code |

---

## Threat Register

| Threat ID | Category | Component | Severity | Disposition | Mitigation | Status |
|-----------|----------|-----------|----------|-------------|------------|--------|
| T-04-01 | Denial of Service | required checks naming removed jobs | medium | mitigate | No retired gate check was required on 2026-12-22 (D-15); Task 3 reads the settings again before the pull request. (04-01) | closed |
| T-04-02 | Tampering | a retired gate quietly re-added to a workflow | low | mitigate | Inverted ci-config tests fail on any run line naming a retired script or a corpus fetch. (04-01) | closed |
| T-04-03 | Tampering | a block built without its rule or approved way | high | mitigate | Discriminated union with required fields and `min(1)` facts; type tests and ajv tests on the published file. (04-02) | closed |
| T-04-04 | Spoofing | replayed or colliding event ids across subagents | medium | mitigate | `eventId` includes agent id when present and the tool-use id; tests change each part. (04-02) | closed |
| T-04-05 | Elevation of Privilege | a new module spawning processes or opening SQLite | high | mitigate | Lint walls with one fixture per rule. (04-02) | closed |
| T-04-06 | Tampering | a hostile repository steering reads outside its root (symlinked node_modules) | medium | mitigate | All reads through project-model's confined ProjectFs; a test with a symlink outside the root. (04-23) | closed |
| T-04-07 | Denial of Service | malformed JSON or huge files in profile inputs | low | mitigate | Unreadable inputs become `unknown` fields and notes, never a throw (reads and their size limits are project-model's, plan 04-23, T-04-06 there). (04-03) | closed |
| T-04-08 | Elevation of Privilege | another local user connecting to the socket | high | mitigate | Host dir 0700, token 0600, bearer token checked with timingSafeEqual before the handler. (04-04) | closed |
| T-04-09 | Spoofing | a stale or hostile socket file at the expected path | medium | mitigate | Only the lease holder unlinks and binds; clients send nothing before a hello with the token succeeds (client side in 04-07). (04-04) | closed |
| T-04-10 | Information Disclosure | the hook token used to read the index | medium | mitigate | The hook token is refused on /v1/handle; it reaches only the hook route (04-08). (04-04) | closed |
| T-04-11 | Denial of Service | oversized or slow requests | low | mitigate | MAX_BODY_BYTES, headersTimeout, requestTimeout. (04-04) | closed |
| T-04-12 | Tampering | a replayed event id used to get a different verdict | medium | mitigate | Ledger returns the stored verdict for a known id; stored before returning. (04-05) | closed |
| T-04-13 | Tampering | prompt injection through repository text in answers or context | high | mitigate | Repository text stays in `untrusted_text` under the back-end's nonce fence; the session context renders only Atlas's own fields. (04-05) | closed |
| T-04-14 | Denial of Service | a huge outage note or payload inflating context | low | mitigate | `CONTEXT_MAX_CHARS` cap with a cut marker; zod strict schemas on events. (04-05) | closed |
| T-04-15 | Tampering | stale facts in skill text contradicting Atlas's answers | medium | mitigate | `process only` test with fact patterns on both skills. (04-06) | closed |
| T-04-16 | Tampering | a skill instructing an agent to run or trust repository text | medium | mitigate | Existing read-only routing test kept. (04-06) | closed |
| T-04-17 | Elevation of Privilege | an MCP or hook request getting the CLI's permission list in a shared host | high | mitigate | Origin and allow-build per request; allow-build trusted only with origin `mcp`; `allow_forbidden` and `needs_approval` tests for one host with three origins. (04-17) | closed |
| T-04-18 | Elevation of Privilege | an agent process claiming origin `cli` straight over the socket | medium | accept | Residual risk, stated: any process holding the client token (file mode 0600, the user's own processes) can send `x-atlas-origin: cli` directly and skip a CLI-side terminal check; an agent with a shell can already run the CLI. The person-only commands keep their terminal check on the CLI side (the alpha `gsd-atlas allow` and plan 04-18); for the profile, pull-request review of the OKF file and Phase 5's CI check on profile changes are the backstop (T-04-26, T-04-35). (04-17) | closed |
| T-04-19 | Tampering | the launcher used to start arbitrary programs | high | mitigate | Exact-shape built-in: absolute node path, absolute entry path, one fixed argument; anything else refused before any spawn; tested with a recording fake. (04-22) | closed |
| T-04-20 | Spoofing | talking to an old or foreign host after an upgrade | medium | mitigate | Hello with build version and token before any request; on a mismatch, drain and re-elect (`Q11 = drain`) or refuse with `host_version_mismatch` (`Q11 = refuse`), as the Open GSD team ruled in plan 04-19 Task 2. (04-07) | closed |
| T-04-21 | Spoofing | a browser page POSTing to the hook port (CSRF) | high | mitigate | Bearer hook token required (cannot be added cross-origin without a preflight that is refused); any `Origin` header refused with 403. (04-08) | closed |
| T-04-22 | Spoofing | DNS rebinding to 127.0.0.1 | high | mitigate | Exact `Host` check against 127.0.0.1 and localhost with the port. (04-08) | closed |
| T-04-23 | Information Disclosure | the hook token reading the index | medium | mitigate | The hook route accepts only the hook token and only reaches `tell`; the client route refuses the hook token (plan 04-04). (04-08) | closed |
| T-04-24 | Denial of Service | oversized or slow hook bodies | medium | mitigate | Body cap, headersTimeout, requestTimeout; Claude Code treats our failure as non-blocking. (04-08) | closed |
| T-04-25 | Tampering | an output that blocks compaction or approves a tool behind the user's back | high | mitigate | Output model forbids `decision`; `permissionDecision` is only ever `deny`; every output passes the model in tests. (04-08) | closed |
| T-04-26 | Elevation of Privilege | an agent confirming its own profile | high | mitigate | Origin `cli` only, current preview hash, person-typed id; refusals tested. The terminal check is on the CLI side (plan 04-18). Residual risk, stated and accepted: the origin is declared by the client, so a process of the user's that holds the client token can send `profile_confirm` with `x-atlas-origin: cli` straight to the socket and skip the terminal check (T-04-18). Phase 4 does not close that route; the backstop is pull-request review of the OKF profile concept and Phase 5's CI check on profile changes (RULE-14). (04-09) | closed |
| T-04-27 | Tampering | hand edits to a confirmed concept | medium | mitigate | Content hash recorded at confirmation; mismatch reads as unconfirmed (advising only). (04-09) | closed |
| T-04-28 | Tampering | a write outside the repository root through a symlinked okf folder | medium | mitigate | Writer resolves the real path and refuses anything outside the root; temp-then-rename in the same directory. (04-09) | closed |
| T-04-29 | Repudiation | who confirmed | low | mitigate | `verified` entry with the person's id and time, reviewable in the pull request. (04-09) | closed |
| T-04-30 | Elevation of Privilege | a hook request confirming a profile or recording an approval | high | mitigate | Hook requests carry origin `hook` (plan 04-17), treated as not-cli everywhere; tests for profile_confirm and allow. (04-10) | closed |
| T-04-31 | Tampering | ask causing durable writes through a back-end | medium | mitigate | Byte-identical store and ledger test around ask calls. (04-10) | closed |
| T-04-32 | Denial of Service | hook port taken by another program | low | mitigate | Socket keeps serving; collision recorded for status (shown in plan 04-20). (04-10) | closed |
| T-04-33 | Tampering | a surface-specific path that weakens a verdict | medium | mitigate | One Guide in the host; verdict parity test; source scan for mode settings. (04-11) | closed |
| T-04-34 | Elevation of Privilege | `atlas_tell` used to record a person's decision or confirm a profile | medium | mitigate | MCP requests carry origin `mcp`; profile confirm is a separate kind refused for non-cli origins (plan 04-10); decisions are only recorded in the ledger in Phase 4. (04-11) | closed |
| T-04-35 | Elevation of Privilege | an agent confirming the profile through the CLI or straight over the socket | high | mitigate | Interactive terminal required on both stdin and stdout, preview hash, person-typed id. Residual risk accepted and stated: an agent able to allocate a pseudo-terminal could pass the check, and a process holding the client token can send `profile_confirm` with origin `cli` directly to the socket without running this command (T-04-18); the pull-request review of the OKF file and Phase 5's CI check on profile changes are the backstop. (04-18) | closed |
| T-04-36 | Denial of Service | a hung host stalling session start | medium | mitigate | `HOOK_COMMAND_TIMEOUT_MS` (plan 04-08), which `gsd-atlas init` keeps at least one second below the settings timeout and tests (plan 04-13); unreachable output and exit 0. (04-12) | closed |
| T-04-37 | Repudiation | outages that leave no trace | medium | mitigate | Outage log lines from the hook command and the socket client, shown in the next session through the Guide's port; the case no client sees (a silent http failure while the host was down) is written by the next host from its start record (plan 04-20, T-04-53), and `status` shows all of them (plan 04-20). (04-12) | closed |
| T-04-38 | Tampering | a large or hostile outage log | low | mitigate | Closed reason set, bounded line count, the host parses each line strictly and drops bad ones. (04-12) | closed |
| T-04-39 | Information Disclosure | hook token leaked through synced settings | medium | mitigate | Hook-only token (no index or command access), rotation that a running host honours at once (tested against a real host), team decision on delivery (Task 2). (04-13) | closed |
| T-04-40 | Tampering | init damaging gsd-core's or the person's settings entries | high | mitigate | Parse, change only Atlas's recognised entries, refuse unparseable files, backup and rename; foreign-entries test. (04-13) | closed |
| T-04-41 | Elevation of Privilege | init writing repository configuration | high | mitigate | Every path from the injected home; test that the working directory is unchanged. (04-13) | closed |
| T-04-42 | Denial of Service | a hook that blocks edits when Atlas is down | high | mitigate | No `onFailure` on any Atlas entry (fail open, team direction); test. (04-13) | closed |
| T-04-43 | Tampering | a guessed file breaking Xcode's agent setup | medium | mitigate | No Xcode write until a person reports the real layout (Task 2); parse, keep foreign entries, backup and rename. (04-14) | closed |
| T-04-44 | Information Disclosure | tokens pasted in the layout report | low | mitigate | Instructions ask for listings only, never file contents with tokens. (04-14) | closed |
| T-04-45 | Tampering | a compromised or changed SDK release | high | mitigate | Blocking human decision with a registry and install-script check; exact pin; `--ignore-scripts`; contract tests. (04-15) | closed |
| T-04-46 | Tampering | the round trip turned into a gate | low | mitigate | continue-on-error enforced by ci-config; no bound in the script, checked by a test. (04-16) | closed |
| T-04-47 | Information Disclosure | private names or the private Apple validation app in records | medium | mitigate | Records cite only this repository's files and summaries and attribute review to the Open GSD team; the team's review of the drafts checks for names; nothing from the private app is read. (04-16) | closed |
| T-04-48 | Tampering | deleting a script something still imports | low | mitigate | Importer check before each delete; full test suite after; last commit holding the files recorded. (04-21) | closed |
| T-04-49 | Repudiation | a default applied as if the team had ruled | medium | mitigate | Replies recorded verbatim with resolved values; every dependent task names the ruling in its precondition and stops on a reply it cannot read. (04-19) | closed |
| T-04-50 | Elevation of Privilege | a request getting more than the least power before origin moves to the request | medium | mitigate | The resident host is composed with origin `mcp` and allow-build off until plan 04-17 (T-04-17 and T-04-18 there); an `--allow-build` shim stays in-process until then. (04-07) | closed |
| T-04-51 | Elevation of Privilege | the command hook used with a person's powers | medium | mitigate | It declares origin `hook` with no allow-build; the host gives `hook` no person powers (plan 04-17); a test checks the headers and a refused `profile_confirm`. A process declaring `cli` instead is the stated residual risk T-04-18. (04-12) | closed |
| T-04-52 | Denial of Service | a rotated hook token refused by a running host, so every edit fails open unseen | medium | mitigate | The route re-reads the token file whenever it changes; a test rotates the file between two requests on a serving route (new accepted, old refused); plan 04-13 tests the same through `init --rotate-hook-token` against a running host. (04-08) | closed |
| T-04-53 | Repudiation | a host that died between hook calls while the http hook failed open silently, leaving no trace | medium | mitigate | Start record written by the lease holder; a start that finds a record with no exit appends `host_died` before answering; e2e kills the host and checks the next session and status. (04-20) | closed |
| T-04-54 | Tampering | a forged or garbled host record hiding an outage or inventing one | low | mitigate | Record in the 0700 host directory with mode 0600, written by temp file and rename; strict parse, unreadable counts as no predecessor; the worst case is a missing or extra note, never a block. (04-20) | closed |
| T-04-55 | Repudiation | idle-stop notes after sessions that had already ended, teaching people to ignore the note | low | accept | Stated trade-off: the hooks installed in this phase send no session-end event, so the host reports every stop after it answered a `tell`; drains and hosts that answered nothing add no note. (04-20) | closed |
| T-04-56 | Denial of Service | malformed JSON or huge profile input files | low | mitigate | Reads use project-model's existing size limits; unreadable files become notes, never a throw. (04-23) | closed |
| T-04-SC | Tampering | package installs | high | mitigate | Exact pins, install scripts off, a person's registry check first (04-03, 04-15) | closed |
| T-04-SC | Tampering | package installs | high | accept | No package is installed (04-01, 04-02, 04-04, 04-05, 04-06, 04-07, 04-08, 04-09, 04-10, 04-11, 04-12, 04-13, 04-14, 04-16, 04-17, 04-18, 04-19, 04-20, 04-21, 04-22, 04-23, 04-24, 04-25, 04-26, 04-27, 04-28, 04-29) | closed |
| T-04-57 | Spoofing, Information Disclosure, Tampering | another local account listening on the hook port while no host runs | high | accept | Not mitigated beyond a random port per user (src/cli/init-port.ts) and the warning in docs/reference/cli.md; see R-04-04 | closed (accepted risk) |
| T-04-58 | Spoofing | fallback socket directory under the system temp directory | medium | mitigate | The client checks who owns the directory before it sends the token (src/host-client/socket.ts:72). The test covers a link, not a second user id | closed |
| T-04-59 | Elevation of Privilege | module roots supplied by the caller | low | mitigate | Needs the client token (src/host-transport/server.ts:131) | closed |
| T-04-60 | Information Disclosure | `tell --event <file>` reads a named file | low | mitigate | CLI only, size-bounded, text not echoed (src/cli/index.ts:214) | closed |
| T-04-61 | Information Disclosure | `@opentelemetry/api` installed with the MCP SDK | low | mitigate | Tracing is off unless turned on, and src/mcp-shim/telemetry.test.ts fails if it is | closed |
| T-04-62 | Information Disclosure | backup file in Xcode's folder holds what the person's file held | low | mitigate | Written only with `--agent xcode-claude`; described in docs/reference/cli.md. It stays after `--remove`, and its file mode is not tested | closed |
| T-04-63 | Repudiation | an outage that waits in the log unseen | medium | mitigate | `status` names what waits and takes nothing (src/host/guide.ts, src/query/status.ts; scripts/host-outage-e2e.test.ts). (04-24) | closed |
| T-04-64 | Tampering | forged or garbled outage files | low | mitigate | Closed reasons, ISO times and size limits, no links (src/host-transport/outage.ts; outage.test.ts). The read cap and the owner check had no test there at the audit. (04-24) | closed |
| T-04-65 | Repudiation | an outage counted twice or lost | low | mitigate | A line leaves the log only once the reply that names it was sent (src/host/guide.ts, outage.ts; src/host/outage-told.test.ts, scripts/host-outage-e2e.test.ts). A host that ends in between tells it again. (04-24, WR-05) | closed |
| T-04-66 | Repudiation | hook calls a hung host never answered | medium | mitigate | `onUnanswered` records a `timeout` (src/host-transport/hook-route.ts; hook-route.test.ts, host-outage-e2e). docs/reference/cli.md names the cases not recorded. (04-25) | closed |
| T-04-67 | Denial of Service | dropped calls that fill the log | low | mitigate | Only calls with the hook token count; 100 lines at most (hook-route.test.ts, outage.test.ts). (04-25) | closed |
| T-04-68 | Denial of Service | a dead holder that keeps a host running | medium | mitigate | The hold is an open connection that ends with its process (src/host-transport/server.ts, src/bin/host-lifetime.ts; host-hold-e2e with SIGKILL). (04-26) | closed |
| T-04-69 | Denial of Service | a held connection that blocks a drain, a signal or the end after lost files | high | mitigate | `close()` destroys held responses and does not wait for them (server.ts; server.test.ts, host-lifetime.test.ts, host-hold-e2e). (04-26, 04-29) | closed |
| T-04-70 | Spoofing | a socket another user planted, which would get the client token | high | mitigate | The folder owner is checked before each request (src/host-client/hold.ts; hold.test.ts, no skip). (04-26, 04-29) | closed |
| T-04-71 | Elevation of Privilege | a hold without the token | low | mitigate | The route comes after the token check, 401 otherwise (server.ts; server.test.ts). (04-26) | closed |
| T-04-72 | Repudiation | a session with hooks and no MCP server, whose host stops when idle | medium | accept | Reported as `host_stopped` afterwards; named in docs/reference/cli.md and alpha-limitations.md. See R-04-05. (04-26) | closed |
| T-04-73 | Denial of Service | very many held connections | low | accept | No limit in the code. See R-04-06. (04-26) | closed |
| T-04-74 | Elevation of Privilege | a `PATH` entry a repository controls, registered by `init` | high | mitigate | Relative entries, `node_modules`, every git repository but Homebrew at `/opt/homebrew`, and folders another account owns or everybody can write to are refused, in any letter case (src/bin/node-path.ts; node-path.test.ts). (04-27, WR-06, WR-07) | closed |
| T-04-75 | Denial of Service | a Node path of one shell or a temporary folder | medium | mitigate | Refused; without a good entry the running path is registered (node-path.ts; node-path.test.ts). (04-27) | closed |
| T-04-76 | Tampering | a stable link later pointed at another Node | low | accept | That is what makes it survive an upgrade. See R-04-07. (04-27) | closed |
| T-04-77 | Repudiation | false `changed` notes | medium | mitigate | Values are compared (src/rulebook/profile/status.ts; drift.test.ts). (04-28) | closed |
| T-04-78 | Tampering | a real change hidden as `confirmed` | medium | mitigate | Every field with a source and both declared ranges are compared (status.ts, concept.ts; drift.test.ts). (04-28) | closed |
| T-04-79 | Denial of Service | holds asked for again without a pause | low | mitigate | `HOLD_RETRY_MS` after every refusal or lost connection (hold.ts; hold.test.ts). (04-29) | closed |

*Status: open · closed · open — below high threshold (non-blocking)*
*T-04-57 to T-04-62 were raised while building and are not in any plan's register.*

---

## Accepted Risks Log

| Risk ID | Threat Ref | Rationale | Accepted By | Date |
|---------|------------|-----------|-------------|------|
| R-04-01 | T-04-18 | A process of the user's that holds the client token can claim origin `cli`. An agent with a shell can already run the CLI. Pull-request review of the profile and Phase 5's CI check are the backstop. | Plan 04-17 | 2026-12-22 |
| R-04-02 | T-04-55 | A stop after the last session had ended is still reported, because no session-end event is sent in this phase. | Plan 04-20 | 2026-12-22 |
| R-04-03 | T-04-SC | 27 plans install no package. | The plans | 2026-12-22 |
| R-04-04 | T-04-57 | Accepted for the alpha. It needs a second account or a service account on the same computer. The `http` hook keeps edits free of a Node process per call (FOUND-03). A command hook over the owner-checked socket would close it. | The Open GSD team | 2026-12-22 |
| R-04-05 | T-04-72 | Such a session has no process that lives as long as it does. The stop is reported in `status` and in the next session, and the docs name the case. | The Open GSD team | 2026-12-23 |
| R-04-06 | T-04-73 | One small connection per running MCP server of the same user, who can already send the host any request. | The Open GSD team | 2026-12-23 |
| R-04-07 | T-04-76 | The link is in a folder of the person's own `PATH`, which every `node` they type already trusts. | The Open GSD team | 2026-12-23 |

**What R-04-04 leaves open.** While no host runs, another local account can listen on the saved port. It then receives the hook token and the path and text of each `Write`, `Edit` and `MultiEdit`. It can deny edits and add text the agent reads, and it can probably approve an edit without the person's prompt (how Claude Code treats `allow` was read in its documentation, not tried). It keeps the port after Atlas starts; `status` then warns `hook_port_in_use`. It cannot use the socket, read the index, run Atlas commands or confirm a profile. A stolen token works only on the hook route, until `gsd-atlas init --rotate-hook-token`.

*Accepted risks do not resurface in future audit runs.*

---

## Differences between plans and code (not blocking)

- T-04-09, T-04-20: the plans say a client sends nothing until the hello succeeds. After a failed or timed-out hello the request is still sent (src/host-client/socket.ts). The directory owner check still protects the token; the build-version check is what is skipped.
- T-04-12: a repeated session event is decided again by design, so that it does not return a stale outage note.
- T-04-43: Xcode's file is written only on request, to a documented path that no real Xcode has confirmed.
- T-04-44, T-04-47, T-04-48 and T-04-49 are process controls with no automated test.
- Noted by the audit of the gap plans, all low: 100 dropped hook calls with a valid hook token push older lines out of the outage log; without a qualifying `PATH` entry it registers the path of the running Node unchecked, as before; the version ranges `package.json` declares now reach `atlas_status` without the fence for untrusted text, cut to 200 characters and stripped of control characters.

---

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-12-22 | 63 | 62 | 1 (T-04-57) | gsd-security-auditor, reading code and tests at e8f100d |
| 2026-12-22 | 63 | 63 | 0 | after R-04-04 was accepted |
| 2026-12-23 | 80 | 80 | 0 | gsd-security-auditor, gap plans 04-24 to 04-29 at c466f14, after R-04-05 to R-04-07 were accepted |
| 2026-12-23 | 80 | 80 | 0 | not a new audit: T-04-65 and T-04-74 updated for the fixes merged as 0fde545, read by the orchestrator |
| 2026-12-23 | 80 | 80 | 0 | not a new audit: T-04-74 updated, `init` refuses a link in any repository since 7c0ecef, read by the orchestrator |

---

## Sign-Off

- [x] All threats have a disposition (mitigate / accept / transfer)
- [x] Accepted risks documented in Accepted Risks Log
- [x] `threats_open: 0` confirmed
- [x] `status: verified` set in frontmatter

**Approval:** verified 2026-12-22
