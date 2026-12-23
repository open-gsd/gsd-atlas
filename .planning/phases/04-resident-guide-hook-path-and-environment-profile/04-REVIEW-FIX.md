---
phase: 04-resident-guide-hook-path-and-environment-profile
fixed_at: 2026-12-23T14:44:48Z
review_path: .planning/phases/04-resident-guide-hook-path-and-environment-profile/04-REVIEW.md
findings_in_scope: 13
fixed: 13
skipped: 0
status: all_fixed
---

# Phase 4: Code Review Fix Report

Each finding was checked against the code first, and all ten were real. Each has a commit with failing tests, then the commit that fixes it. WR-04, IN-01 and IN-02 are one change to the same client and share a pair.

## Fixed Issues

### CR-01: A verdict is reused across repositories, sessions and event kinds that share an id

- **Files changed:** `src/guide/ledger.ts`, `src/guide/tell.ts`, `src/guide/guide.ts`, `src/guide/tools.ts`, `src/guide/index.ts`, `src/host/guide.ts`, `docs/reference/mcp.md`
- **Commits:** f94da6f (tests), 9f62898 (fix)
- **What was done:** a stored verdict is found by repository, session, agent, event kind and id together. The host fills in the resolved worktree root. The surface is not part of the key, so the hook and the CLI still share a verdict for the same event. The ledger schema is version 2. A version 1 file holds no repository, so it is dropped and starts empty.
- **Proof:** `src/guide/ledger.test.ts` and `src/guide/tell.test.ts` (another repository, session, agent or kind), `src/host/guide.test.ts` "an id is one event per repository, whichever way the session names its directory", `scripts/verdict-parity.test.ts`

### CR-02: `atlas_tell` publishes a top-level `oneOf` input schema

- **Files changed:** `src/guide/schema.ts`, `src/guide/tools.ts`, `src/guide/tell.ts`, `src/cli/tool-commands.ts`, `docs/reference/mcp.md`
- **Commits:** 948afe5 (tests), fb676ee (fix)
- **What was done:** the tool publishes one strict object. `action` is optional there, and its description says which kinds require it. The host still checks the full event schema, so an event without a required action is refused with a message that names the field. The published schema files did not change.
- **Proof:** `src/mcp-shim/mcp.test.ts` (all 14 tools, no top-level `oneOf`, `anyOf` or `allOf`), `scripts/mcp-stdio.test.ts`, `src/guide/tools.test.ts`, `src/cli/tools.test.ts`
- **Not checked:** no request was made to Anthropic's API.

### WR-01: Hook calls the host refuses leave no trace, and edits go unchecked

- **Files changed:** `src/host-transport/hook-route.ts`, `src/hook-adapters/claude-code.ts`, `src/bin/gsd-atlas-host.ts`, `src/bin/compose.ts`, `src/host/types.ts`, `src/host/host.ts`, `src/host/guide.ts`, `src/host/index.ts`, `src/query/types.ts`, `src/query/status.ts`, `docs/reference/cli.md`, `docs/reference/mcp.md`
- **Commits:** 3d45bd5 (tests), f5b58fa (fix)
- **What was done:** the host counts calls with a wrong token, calls while its token file held no token, and payloads it could not read as an edit, with the time of the last one. `status` and `atlas_status` carry them as `guide.hook_refusals`, with an index and without. When there were any, `gsd-atlas status` prints a line that says nothing was checked for them and to run `gsd-atlas init`. No token or payload is kept. The counts last until the host ends.
- **Proof:** `scripts/host-hook-e2e.test.ts` "status counts the hook calls the host refused, with an index and without, and shows none of what they sent", `src/query/status.test.ts`, `src/host-transport/hook-route.test.ts`, `src/hook-adapters/claude-code.test.ts`

### WR-02: Draining a host with a request in flight records the exit as `idle`

- **Files changed:** `src/host-transport/server.ts`, `src/bin/gsd-atlas-host.ts`
- **Commits:** 5c6337b (test), bcfffa9 (fix)
- **What was done:** the host stops its one-second look at its own files as soon as a drain begins, so its removed socket no longer counts as a reason to end.
- **Proof:** `scripts/host-drain.test.ts` (new; it recorded `idle` before the fix and `drain` after it)

### WR-03: `ask how` and `ask impact` always report `tier: "grammar"`

- **Files changed:** `src/query/envelope.ts`, `src/query/context.ts`, `src/query/impact.ts`, `src/query/index.ts`, `src/host/guide.ts`, `docs/reference/cli.md`, `docs/reference/mcp.md`
- **Commits:** b01ef79 (tests), d13e593 (fix)
- **What was done:** `code_context` and `code_impact` now report the weakest tier of the facts they show, and `ask` reports the weakest tier over its symbols. An import hop counts as `grammar`, and so does an answer with no tiered fact.
- **Proof:** `src/query/context.test.ts`, `src/query/impact.test.ts`, `src/host/guide.test.ts` "ask names the tier of the code tools, and the weakest one of several symbols"

### WR-04: A request to the host has no time limit

- **Files changed:** `src/host-transport/exchange.ts` (new), `src/host-transport/election.ts`, `src/host-transport/server.ts`, `src/host-transport/defaults.ts`, `src/host-transport/index.ts`, `src/host-client/socket.ts`, `docs/reference/cli.md`, `docs/reference/mcp.md`
- **Commits:** 49cdf88 (tests), 7e582e0 (fix)
- **What was done:** the limit is on silence, not on the length of a request. While the host works on a request it sends an interim `102 Processing` every 5 seconds, also while it drains. A client that hears nothing for 60 seconds answers `host_unreachable`, records one `timeout` outage, sends nothing again and starts no host.
- **Why 60 seconds:** builds were measured on a real host at a load average of 55 to 90. With 12,103 files (60.7 s of building) the slowest hello took 302 ms, so indexing does not block the event loop for long. The longest known block is SQLite's busy timeout of 5 seconds.
- **After a failed hello:** a host that takes the connection and never answers the hello is now given no request. When the hello fails at once, because the connection is refused or the answer is not a hello, the client goes on as before. This narrows the difference noted for T-04-09 and T-04-20 in 04-SECURITY.md and does not close it.
- **Proof:** `src/host-client/socket.test.ts` "the socket client and a host that stops answering" (four tests), `src/host-transport/server.test.ts` "says that it is still working while a request runs, also once it is draining, and then answers it". By hand: with a real host stopped by SIGSTOP, `gsd-atlas build` gave up after 60 seconds, and the same host answered `status` once it was resumed.

### IN-01: Every kind of request is sent again after a lost connection

- **Files changed:** `src/host-client/socket.ts`, `docs/reference/cli.md`
- **Commits:** 49cdf88 (tests), 7e582e0 (fix)
- **What was done:** after a broken connection only the code tools, `ask`, `tell`, `status`, `index_state`, `history`, `profile_preview` and `profile_status` are sent once more. Any other kind, and any kind added later, answers `host_unreachable` and says that it is not known whether it was carried out. A refused connection or a `draining` answer means the host was given nothing, so every kind is still sent once more.
- **Proof:** `src/host-client/socket.test.ts` "a connection lost after the request was sent" (three tests)

### IN-02: A newer client gives up while an older host finishes a long drain

- **Files changed:** `src/host-client/socket.ts`, `src/host-transport/election.ts`, `docs/reference/cli.md`
- **Commits:** 49cdf88 (tests), 7e582e0 (fix)
- **What was done:** the wait keeps its limit of 600 tries. After it, the client says that the host of the older build is still finishing its requests, that nothing was run, and to try again. A client that did not ask for the drain itself gets a text that names both causes, a host that is starting and one that is stopping.
- **Proof:** `src/host-client/socket.test.ts` "says so when the old host is still finishing its requests, and starts no second one beside it", `src/host-transport/election.test.ts`

### IN-03: A damaged token file is never repaired

- **Files changed:** `src/host-transport/tokens.ts`, `src/host-transport/server.ts`, `src/host-transport/index.ts`, `src/bin/host-lifetime.ts`, `src/bin/gsd-atlas-host.ts`
- **Commits:** 8a30d33 (tests), 1206873 (fix)
- **What was done:** the process that holds the host lease replaces a token file that holds no token, when it starts and at its one-second look. No other process does, so two cannot replace it at once. A replaced hook token makes the copy in Claude Code's settings stale. WR-01's line in `status` then shows the refused calls.
- **Proof:** `src/host-transport/security.test.ts`, `src/bin/host-lifetime.test.ts`, `scripts/host-hook-e2e.test.ts` "a serving host replaces a token file that was damaged..."

### IN-04: An old host that lost its files can remove its successor's socket

- **Files changed:** `src/host-transport/server.ts`
- **Commits:** d674eeb (tests), 91ef45f (fix)
- **What was done:** the socket is bound under a name of its own and then renamed to the path clients use. On closing, a host removes that path only while the file there is its own.
- **Proof:** `src/host-transport/security.test.ts` "host socket: the socket file"

The review of plans 04-24 to 04-29 (04-REVIEW.md) had three findings. The Open GSD team asked for all three, for the hidden characters the security audit named (U5) and for the two missing tests. Merged as 0fde545.

### WR-05: An outage note is taken for a reply that nobody receives

- **Files changed:** `src/host/guide.ts`, `src/host/host.ts`, `src/host/types.ts`, `src/host-transport/outage.ts`, `src/host-transport/server.ts`, `src/bin/gsd-atlas-host.ts`, `src/guide/guide.ts` (comment), `docs/reference/cli.md`
- **Commits:** 5c46ec4 (tests), ac7d2ec (fix), da07702 (a test comment)
- **What was done:** the host reads the log without taking it. The socket server says whether the reply was sent, and only then are the lines it named dropped, counted and kept as last told. Replies that overlap name different outages. A host that ends in between leaves its lines waiting, so a session can be told twice and never not at all. A line appended while the log is rewritten is carried over, which now holds for the cut at 100 lines too.
- **Limit:** sent means written to a connection that was still open. A client that dies with the reply unread still counts as told.
- **After the first CI run:** on Node 24.16.0 `writableFinished` is true also when the write failed, so a note written to nobody still counted as told. The connection must now have no error either (407af2a), and the hook route checks the same (ab31d73 test, 5d7a375 fix). Merged as 1f86fe5.
- **Proof:** `src/host/outage-told.test.ts` (new), `src/host-transport/server.test.ts`, `src/host-transport/outage.test.ts`, `scripts/host-outage-e2e.test.ts`

### WR-06: A link that another user can replace is registered to run at every session start

- **Files changed:** `src/bin/node-path.ts`, `docs/reference/cli.md`
- **Commits:** 838d7ac (tests), 2fa88a4 (fix)
- **What was done:** each folder a link lies in or leads through, and each one above, must belong to this user or root and must not be writable for everybody. Group write is allowed, because Homebrew's `bin` has it. Without such an entry the path of the running Node is registered, as before.
- **Limit:** only owner and mode are read, not access control lists.
- **Proof:** `src/bin/node-path.test.ts`

### WR-07: The repository and temporary-folder refusals are bypassed by letter case

- **Files changed:** `src/bin/node-path.ts`, `docs/reference/cli.md`
- **Commits:** f6f5d28 (tests), 24368a7 (fix)
- **What was done:** refused folders are compared by device and inode and no longer by their text. `node_modules` and `fnm_multishells` are refused in any letter case.
- **Proof:** `src/bin/node-path.test.ts`, skipped on a volume that tells letter case apart

### From the security audit

- **Hidden characters (U5):** text from a repository that the CLI prints for a person shows format characters escaped, such as those that change the reading order. JSON on stdout is unchanged. Commits 5702676 (tests), a555f29 (fix); `src/query/fence.ts`, `src/cli/text.ts`, `src/cli/profile.ts`, `src/cli/diagnostics.ts`; proof in `src/cli/profile.test.ts`.
- **Missing tests (T-04-78, T-04-79):** commit 04136df adds a case each for `ts_lib` and the installed `types_node` in `src/rulebook/profile/drift.test.ts`, and for the pause between holds in `src/host-client/hold.test.ts`. Each failed with its protection taken out by hand.

## Skipped Issues

None.

## Existing assertions that changed

- `src/guide/ledger.test.ts`: calls take the full key; the schema version is 2; the "newer" file is version 3; "the first verdict stored for an id stays" stores the same key twice, because the kind is now part of the key.
- `src/guide/tell.test.ts`, `scripts/verdict-parity.test.ts`, `scripts/host-hook-e2e.test.ts`: the ledger is looked up by the full key.
- `src/guide/tools.test.ts`: `atlas_tell`'s schema is no longer compared with the event schema; a new test compares its fields, kinds, actions and required list.
- `src/mcp-shim/mcp.test.ts`: the strictness check no longer accepts a union.
- `src/host-transport/hook-route.test.ts`, `src/hook-adapters/claude-code.test.ts`: refusals are read from a callback, because the two `diagnostics()` counters that nothing read are gone. The wrong-token case is new.
- `src/host/read-only.test.ts`: the expected `guide` object has `hook_refusals`.

## Checks

- The tests of every module touched and the named scripts: 1,470 passed, none failed or skipped.
- `npm run lint`, `npm run typecheck` and `npm run schema:check` passed.
- The full suite was not run here. It is left for after the merge.
- No host process was left running.
