---
phase: 04-resident-guide-hook-path-and-environment-profile
reviewed: 2026-12-23T14:18:06Z
depth: standard
files_reviewed: 18
files_reviewed_list:
  - src/bin/gsd-atlas-host.ts
  - src/bin/gsd-atlas-mcp.ts
  - src/bin/gsd-atlas.ts
  - src/bin/host-lifetime.ts
  - src/bin/node-path.ts
  - src/cli/profile.ts
  - src/host-client/hold.ts
  - src/host-client/index.ts
  - src/host-transport/hook-route.ts
  - src/host-transport/index.ts
  - src/host-transport/outage.ts
  - src/host-transport/server.ts
  - src/host/guide.ts
  - src/query/status.ts
  - src/query/types.ts
  - src/rulebook/profile/concept.ts
  - src/rulebook/profile/propose.ts
  - src/rulebook/profile/status.ts
findings:
  critical: 0
  warning: 3
  info: 0
  total: 3
  necessity: 0
status: issues_found
---

# Phase 4: Code Review Report (gap plans)

**Reviewed:** 2026-12-23T14:18:06Z
**Depth:** standard
**Files Reviewed:** 18
**Status:** issues_found

## Summary

The scope was what plans 04-24 to 04-29 changed since commit 0887a4d, read with the whole file. This report replaces the earlier review of the phase, whose ten findings (CR-01, CR-02, WR-01 to WR-04, IN-01 to IN-04) are recorded as fixed.

There are no blockers and three warnings. An outage note can be taken from the log for a client that has already given up, so no session hears of it and `status` counts it as told. `stableNodePath` can register a link in a folder that another user can write to. Its refusal of repository and temporary folders does not hold when a `PATH` entry differs from the folder on disk only in letter case.

All three were reproduced with throwaway scripts in the session scratchpad that imported the source files. No test file, build or full suite was run.

No finding on the held connection (races with close, drain, idle expiry and stop, timers, retries), on the pending and told counts, or on the profile comparison. A call that a caller gives up after the hook route has started closing is not recorded (reproduced); `docs/reference/cli.md:292` names that as a limit, so it is not a finding. No necessity findings. No structural findings were provided.

## Narrative Findings (AI reviewer)

## Warnings

### WR-05: An outage note is taken for a reply that nobody receives

**File:** `src/host/guide.ts:334-340`, `src/guide/tell.ts:55-61`, `src/host-transport/server.ts:217-225`, `src/bin/hook-command.ts:109-113`

**Issue:** WARNING. `outageNote` empties the log while the verdict is being built, raises `count` and writes `last-outage.json`. Nothing checks that the client is still there. The `SessionStart` command hook gives up after 3 seconds (`HOOK_COMMAND_TIMEOUT_MS`), records a `timeout`, tells the person to run `gsd-atlas status`, and exits. A request that the host already has is still served. A host that is slow at that moment, for example one just launched that is resolving its first repository, then takes the earlier outages and the new `timeout` line and answers into a closed connection.

The result: no session is told, `status` shows nothing pending, and it counts the outages as "told to a session by this host".

Reproduced with `serveHostSocket` and `composeGuide`, one `host_died` line in the log, a handler delayed 300 ms and a client that gave up after 100 ms. The reply held the note and was dropped. Afterwards `pendingOutages` returned 0 lines and `outageCounts().count` was 1.

The take at build time is older than the gap plans. It matters more now that `status` states which outages a session has been told of (D-20). The accepted risk T-04-65 covers a host that dies between taking and telling, not a client that left.

**Fix:** Commit the take only when the reply has been delivered. One way: the Guide reads the log without taking it (`pendingOutages`), and the socket server calls back once the response has closed with `writableFinished` true, at which point exactly the lines that were read are removed and counted. A smaller change that covers the common case is to restore the lines when the client has gone:

```typescript
// server.ts, in answer()
response.once('close', () => {
  if (!response.writableFinished) options.onUndelivered?.(request);
});
// The host then appends the lines it took for that request back to the log, and takes them out of `count`.
```

Add a test that gives up on a `session_start` and asserts that the outage is still pending.

### WR-06: A link that another user can replace is registered to run at every session start

**File:** `src/bin/node-path.ts:93-110` (stated intent at lines 6 and 48-52)

**Issue:** WARNING. A candidate is refused only for where it lies (temporary folders, the repository, `node_modules`, `fnm_multishells`). Owner and mode are never read. A `PATH` folder that another account can write to, holding a `node` link to the running Node, passes. That account can later point the link at its own program, which the agent then runs with this user's rights as the MCP server and both command hooks. Before plan 04-27 the registered path was `execPath`, which that account could not redirect unless it already owned the Node installation.

Reproduced: with a `PATH` entry of mode 0777 holding a link to the running Node, `stableNodePath` returned that link.

The preconditions are narrow: a shared machine or a badly set folder mode, and that folder on the user's `PATH` ahead of any other qualifying entry. The accepted risk T-04-76 in plan 04-27 is about a package manager re-pointing its own link; the user docs name no limit for another account.

**Fix:** For each place in `placesOnTheWay`, and each folder above it, require an owner that is this user or root and no world-write bit (a sticky world-writable folder should not qualify either). Do not refuse group-write, because Homebrew's `bin` has it.

```typescript
const uid = process.getuid?.();
const safe = (place: string): boolean => {
  for (let folder = path.dirname(place); ; folder = path.dirname(folder)) {
    const stat = fs.statSync(folder);
    if (uid !== undefined && stat.uid !== uid && stat.uid !== 0) return false;
    if ((stat.mode & 0o002) !== 0) return false;
    if (folder === path.dirname(folder)) return true;
  }
};
// qualifies: placesOnTheWay(candidate).every((place) => lasts(place) && safe(place))
```

### WR-07: The repository and temporary-folder refusals are bypassed by letter case

**File:** `src/bin/node-path.ts:26-29`, `src/bin/node-path.ts:53-70`, `src/bin/node-path.ts:93-96`

**Issue:** WARNING. The refused folders go through `fs.realpathSync.native`, which returns the spelling on disk. The places of a candidate are joined from the text of the `PATH` entry (line 58) and are never canonicalised. `isWithin` compares the two as text. On a case-insensitive volume, the macOS default, an entry spelled in another case is therefore outside every refused folder. The same applies to the `node_modules` and `fnm_multishells` segment checks.

Reproduced on macOS: in a repository at `.../Proj`, with `Proj/tools/node` linking to the running Node, the entry `.../Proj/tools` was refused and the entry `.../proj/tools` was registered. The repository can then change what that path runs, which is what the mitigation of T-04-74 (rated high in plan 04-27) is meant to stop.

**Fix:** Bring each place's folder to its spelling on disk before it is compared. `realpathSync.native` does that on macOS, and the folders are already free of links at this point.

```typescript
// in qualifies
placesOnTheWay(candidate)
  .map((place) => path.join(fs.realpathSync.native(path.dirname(place)), path.basename(place)))
  .every(lasts)
```

Add a test for an entry in another case, skipped where the file system tells the two apart.

---

_Reviewed: 2026-12-23T14:18:06Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
