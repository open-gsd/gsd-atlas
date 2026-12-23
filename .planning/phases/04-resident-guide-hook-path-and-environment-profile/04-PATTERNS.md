# Phase 4: Resident Guide, Hook Path and Environment Profile - Pattern Map (gap closure)

**Mapped:** 2026-12-23
**Scope:** D-20 (outages in `status`), D-21 (idle stop), D-26 (registered Node path), D-27 (false profile change)
**Files analyzed:** 16 source files and docs, plus their tests
**Analogs found:** all but two pieces (a held connection, a stable-executable-path lookup)

File names marked "new" are suggestions. ADR references are to open proposals.

## File Classification

| File | Gap | Role | Data flow | Closest analog | Match |
|------|-----|------|-----------|----------------|-------|
| `src/host-transport/outage.ts` | D-20 | utility | file I/O | its own `takeOutages`/`tailLines` | exact |
| new last-outage state file (beside `host-record.ts`) | D-20 | store | file I/O | `src/host-transport/host-record.ts` | exact |
| `src/host-transport/paths.ts`, `defaults.ts`, `index.ts` | D-20 | config | - | `hostRecord` entry | exact |
| `src/host/guide.ts`, `src/host/host.ts` | D-20 | service | transform | `outageNote`, `guideStatus` | exact |
| `src/query/types.ts`, `src/query/status.ts` | D-20 | model, formatter | request-response | `outages`, `outageLine` | exact |
| `src/host-transport/server.ts` | D-21 | route | long-lived request | `answer` keepalive (partial) | partial |
| new `src/host-client/hold.ts`, `index.ts` | D-21 | client | long-lived request | `drainResidentHost`, `exchange` | partial |
| `src/bin/gsd-atlas-mcp.ts` | D-21 | composition root | event-driven | its own lazy composition | role |
| `src/bin/host-lifetime.ts`, `gsd-atlas-host.ts` | D-21 | service | event-driven | `track()` / `inFlight` | exact |
| new `src/bin/node-path.ts`, `src/bin/gsd-atlas.ts` | D-26 | utility | file I/O | `resolvePosix` (PATH walk) | partial |
| `src/rulebook/profile/status.ts` | D-27 | service | transform | `profileDifference` | exact |
| `docs/reference/cli.md` (lines 281-291, 322, 344, 353, 370, 525) | all | docs | - | - | - |

## Pattern Assignments

### D-20: read pending outages without taking them

**Analog:** `src/host-transport/outage.ts`. A peek is `takeOutages` (lines 109-123) without the rename and discard. It reuses `tailLines` (lines 61-73, `O_NOFOLLOW`, bounded read) and `parseLine` (lines 44-58, closed key set).

```ts
// outage.ts 109-119
export function takeOutages(paths: OutageLog): Outage[] {
  if (!isOwnDirectory(paths.dir)) return [];
  const taken = beside(paths.outageLog);
  try {
    // Renamed first: an outage appended from here on starts a new log.
    fs.renameSync(paths.outageLog, taken);
    return tailLines(taken)
      .slice(-MAX_LINES)
      .flatMap((line) => parseLine(line) ?? []);
  } catch {
    return [];
```

Who appends: the host at start (`gsd-atlas-host.ts:72`), the socket client (`host-client/socket.ts:622` region, `appendOutage(paths, { surface: options.origin, reason: outageOf(error) })`), and the command hook (`bin/hook-command.ts:97-100`, `unreachable`). No writer needs to change.

### D-20: keep the last told outage across a restart

**Analog:** `src/host-transport/host-record.ts`.

```ts
// host-record.ts 90-105: private dir, temp name, mode 0600, 'wx', rename, never throws
function write(paths: HostRecordPaths, record: HostRecord): void {
  const temp = path.join(path.dirname(paths.hostRecord), `.${path.basename(paths.hostRecord)}.${randomUUID()}.tmp`);
  try {
    ensurePrivateDir(paths.dir);
    fs.writeFileSync(temp, `${JSON.stringify(record)}\n`, { mode: 0o600, flag: 'wx' });
    fs.renameSync(temp, paths.hostRecord);
  } catch {
```

```ts
// host-record.ts 74-87: tolerant, bounded, no link following
if (!isOwnDirectory(paths.dir)) return undefined;
const fd = fs.openSync(paths.hostRecord, fs.constants.O_RDONLY | NO_FOLLOW);
const read = fs.readSync(fd, bytes, 0, bytes.length, 0);
return read > MAX_BYTES ? undefined : recordOf(JSON.parse(bytes.toString('utf8', 0, read)));
```

- Validate with `shaped(value, keys)` (lines 50-53) plus `isTime`/`isCount` (lines 46-47). The stored text reaches `status`, so keep the closed `OUTAGE_REASONS` check.
- Prefer a separate file over a new key in `host.json`: `shaped` rejects unknown keys (line 64), so an older build would read the whole record as "no predecessor".
- A new file needs `defaults.ts:16-17` (name), `paths.ts:136-145` and `178-188` (`HostPaths`), and breaks the `deepStrictEqual` in `paths.test.ts:21-29`.
- `ensurePrivateDir` / `isOwnDirectory`: `tokens.ts:16-30`.

### D-20: show it in `status`

- `host/guide.ts:307` holds `outages` in memory; `outageNote` (314-323) is the only writer and the place to persist; `outageCounts: () => outages` (383). The initial value should come from the saved file.
- `host/host.ts:385-395` (`guideStatus`) assembles the facts. It serves both the indexed reply and the `not_indexed` refusal, so one change covers both.
- `query/types.ts:134-140` is the `GuideStatus.outages` shape. `query/status.ts`:

```ts
// status.ts 119-127
function outageLine({ outages: { count, last_reason, last_at, since } }: GuideStatus): string {
  if (count === 0) return 'outages: none told to a session by this host';
  ...
export function guideLines(guide: GuideStatus): string[] {
  return [profileLine(guide), hostLine(guide), ...refusalLines(guide), outageLine(guide)];
}
```

`refusalLines` (lines 107-117) is the analog for a line that appears only when there is something to say (for pending outages). Keeping the existing none-told string and adding a separate pending line breaks the fewest assertions.

### D-21: the idle stop

**What exists today**
- Nothing holds a long-lived connection to the socket. `exchange` opens one per request (`exchange.ts:64-70`, `agent: false`). The MCP shim composes no client until the first tool call (`gsd-atlas-mcp.ts:44-48`). Hooks are one POST each.
- Idle test: `host-lifetime.ts:49`, `inFlight === 0 && clock.now() - idleSince >= idleMs`. `track()` (65-73) raises `inFlight`. `idleMs: HOST_DEFAULTS.idleEvictMs` at `gsd-atlas-host.ts:149`; only `/v1/handle` and hook calls are tracked (`gsd-atlas-host.ts:137, 142, 174`). Hello is not tracked and does not reset the idle time.
- Connection counting: `server.ts:111` `connections: Map<Socket, number>` of unfinished responses; incremented at 207-214, set to 0 on `connection` (224-227); `working` (116) holds request promises.

**Drain and shutdown with open connections** (`server.ts:229-242`)

```ts
for (const [socket, count] of connections) if (count === 0) socket.destroy();
closed = stopped.then(async () => {
  await Promise.allSettled(working);
});
```

A held request has `count > 0` and sits in `working`: it would block `close()`, so drain (upgrade, `init` port change), SIGTERM and `createHostExit` (`host-exit.ts:26-31`) would never finish. A hold route must be kept out of `working`, and `close()` must end held responses itself. After a drain starts, `route` answers 503 (`server.ts:145-149`). The hook route has its own `closeAllConnections()` (`hook-route.ts:170-178`).

**Analog for the route:** `answer` in `server.ts:189-197` (`102 Processing` every `keepaliveMs`, default 5 s), which `exchange` already treats as a sign of life (`exchange.ts:79`; silence limit 60 s, `defaults.ts:39`). Put the route after the token check, beside `/v1/drain` (`server.ts:150-162`). `exchange` buffers until `end`, takes no abort signal and keeps its socket ref'd, so a holder needs its own `http.request`, built like `exchange.ts:57-70` (token only into a directory this user owns), with a way to destroy it when stdin ends.

**Analog for the client call:** `drainResidentHost` (`host-client/socket.ts:123-132`): `sayHello` first, start nothing, never throw.

**Constraints**
- `mcp-shim` is an adapter and may import only `host-client` (`eslint.config.js:58, 135-141`). `bin` wires it.
- "initialize and tools/list start no host" is asserted (`scripts/host-resident-e2e.test.ts:188`; also `scripts/mcp-stdio.test.ts:233-255`). The holder may join a serving host but must not launch one at shim start.
- A shim that only joins must retry: the host may start later (SessionStart hook) or be replaced.
- A session without the MCP server gets no protection from a held connection.
- `scripts/test-helpers/resident-host.ts:44-61` stops hosts by drain, so a held connection that blocks drain would hang many e2e tests.
- Alternative with no connection: a longer or configurable idle time. `gsd-atlas-host.ts:149` ignores the user's `host.idleEvictMs` (verification anti-pattern, Info). This alone does not close the gap.
- An idle exit after `tells > 0` is already reported as `host_stopped` (`host-record.ts:114-119`).

**Testing:** `serveResidentHost` has no clock or idle option. `ResidentHostOptions.wrapRunner` (`gsd-atlas-host.ts:49-50`) is the "TEST HOOK" pattern to follow for adding one.

### D-26: a Node path that survives an upgrade

**Only source of the value:** `bin/gsd-atlas.ts:71` `mcp: { command: process.execPath, args: [mcpEntry] }`. Everything else flows from it: MCP entries (`init-targets.ts:174, 196`, `renderCodex` 502) and command hooks (`init.ts:437` `nodePath: env.mcp.command` to `init-hooks.ts:82`). `launchProblem` (`init.ts:138-148`) already requires an absolute path.

**Analog (partial):** PATH walk in `command-runner/exec-resolve.ts`:

```ts
// exec-resolve.ts 87-91
for (const dir of pathVar.split(p.delimiter)) {
  if (dir === '') continue;
  const candidate = p.join(dir, name);
  if (exists(candidate)) return { ok: true, path: candidate };
}
```

No code finds a stable alias of the running binary. The lookup should accept a candidate only when it is absolute and its `realpath` equals `realpath(process.execPath)`, else keep `process.execPath`. `resolveExecutable('node')` alone returns the first PATH hit, which may be another Node. Skip relative PATH entries.

- Put it in `src/bin` as a small module with injected `env`, `execPath` and `realpath`, like `host-exit.ts` (lines 9-20), so it has a test; nothing covers the top level of `gsd-atlas.ts`.
- Do not change `compose.ts:241` or `real.ts:391`: the launcher requires `process.execPath` exactly.
- Re-running `init` replaces old entries: command hooks are matched by the entry's basename, not the Node path (`init-hooks.ts:62, 167-169`).
- Version managers with only versioned folders have no stable path; the fallback covers them. `cliEntry` and `mcpEntry` paths are outside D-26.

### D-27: the false profile change

```ts
// rulebook/profile/status.ts 111-113
const proposal = await proposeProfile({ fs: deps.fs, root: deps.root });
if (proposal.inputs_sha256 === confirmed.inputsSha256) return { status: 'confirmed', advising_only: false, profile };
return { status: 'changed', ..., difference: profileDifference(profile, proposal) };
```

**Do not just treat an empty `profileDifference` as confirmed.** Two traps:
1. `profileDifference` (lines 92-98) compares the confirmed values, person edits included, with an unedited proposal. A profile confirmed with `--set node_floor=...` or `rule_packs` always differs, so it would still flip to `changed` on a description edit.
2. `valuesOf` (`concept.ts:101-112`) omits the declared ranges of `typescript` and `@types/node`, which are profile fields (`concept.ts:79, 85`). A changed range alone would be missed.

**Better basis:** the concept already stores the evidence per field (`concept.ts:87-96`: `field`, `file`, `key`, `raw`, `chain`, `file-sha256`; shape at `status.ts:49-58`). Comparing the proposal's evidence with it, ignoring `file-sha256`, needs no new stored data and handles edits and declared ranges. Remaining edge: a raw rewrite with the same meaning (`>=24.0.0` to `>=24`) reads as `changed` with an empty difference; also compare derived values if that matters.

`propose.ts:139-144` (`inputsHash`) can stay: it is in the preview hash and in the stored `content-sha256`. Changing it would turn every existing confirmation into `changed`.

The wording for an empty difference is at `query/status.ts:91` and `query/types.ts:106`, `status.ts:35`.

## Shared Patterns

- **State files:** private dir, temp name then rename, `O_NOFOLLOW`, bounded strict read, never throw (`host-record.ts:74-106`, `outage.ts:91-106`, `tokens.ts:232-243`).
- **Repository or log text shown to a person:** closed sets and `cleanValue` (`guide.ts:139-140`).
- **Test hooks:** optional injected `clock`, `launch`, `connect`, `silentMs`, marked "TEST HOOK" (`socket.ts:26-32`, `hook-command.ts:29-32`).
- **Import walls (`eslint.config.js`):** adapters `cli`, `mcp-shim`, `hook-adapters` import only `host-client` (lines 58, 135-141); cross-module imports go through `index.ts` (91-94, 144); `child_process` only in `command-runner` (113-115); `rulebook` never imports the TypeScript package (86-89); no `console` (202-205).

## Tests: helpers and assertions

| Need | File and helpers |
|------|------------------|
| Fake clock | `FakeClock` (`src/test-kit/fake-clock.ts:14`, `advance`, `pending`); `world()` in `src/bin/host-lifetime.test.ts:18-31` |
| Real host in a temp home | `makeWorld` in `scripts/host-outage-e2e.test.ts:103-181` (`sessionStart`, `guide`, `editHook`, `run`), `end()` 186-193; `pinTestHookPort` (`scripts/test-helpers/hook-port.ts`); `stopResidentHost` (`resident-host.ts:45`) |
| In-process host | `serveResidentHost` as in `scripts/host-drain.test.ts:25-67`; `scripts/host-hook-e2e.test.ts:74` |
| Outage log | `logIn` in `src/host-transport/outage.test.ts:14-19`; `outages()` in `src/bin/hook-command.test.ts:137`, `src/host-client/socket.test.ts:342` |
| `status` text and JSON | `GUIDE`, `resident`, `guideOf` in `src/query/status.test.ts:350-370`; `FACTS` in `src/host/status-guide.test.ts:18-24` |
| `init` output | `makeRig` in `src/cli/init.test.ts:110` (injects `command: NODE`); `rendered`, `atlasHooks` in `init-hooks.test.ts:52-72`; also `init-xcode.test.ts`, `init-skills.test.ts`, `scripts/init-rotate-e2e.test.ts` |
| Profile drift | `confirmed()`, `previewOf`, `confirm` in `src/rulebook/profile/drift.test.ts:40-71`; `scripts/profile-cli-e2e.test.ts:86` |

### Existing assertions that will or may break

| Assertion | Breaks when |
|-----------|-------------|
| `drift.test.ts:109-115` (`.nvmrc` comment gives `changed`, `[]`) | **Will break** under D-27 (assuming the `.nvmrc` raw value excludes the comment) |
| `query/status.test.ts:387` (`no field did`) | Only if that wording is removed |
| `query/status.test.ts:410` (`one.length === 4`), `415-419`, `426` (`after[2]`) | An added or reworded outage line in the fixtures' state |
| `query/status.test.ts:357`, `host/status-guide.test.ts:23` | Type errors if `GuideStatus.outages` or the facts gain required keys |
| `host/read-only.test.ts:115`, `scripts/hook-command-e2e.test.ts:290, 294` (`deepEqual` on counts) | New keys on `OutageCounts`, or line 290 if counts load from a saved file (that world has already told one outage) |
| `host-outage-e2e.test.ts:263, 291` (none-told line) | Only if that line changes; a pending `host_died` exists at both points |
| `host-outage-e2e.test.ts:295` (`count === 0`), `266`, `303` (`count` 1) | If `count` comes to include pending outages; 250 and 328 should hold |
| `paths.test.ts:21-29` | New `HostPaths` member |
| `outage.test.ts:40, 96, 108` | Should hold if the peek is a new function |
| `host-resident-e2e.test.ts:188`, `mcp-stdio.test.ts:233-255` | A holder that launches a host or creates files at shim start |
| `init*.test.ts` | Should hold: they inject the command. A resolver inside `cli/init.ts` would break them |
| `profile-cli-e2e.test.ts:113, 117`, `host/profile.test.ts:105-107` | Should hold: they change real fields. Line 113 shows the edited-confirmation difference behind trap 1 |

New tests to add: D-27 description-only edit, also over an edited confirmation, and a declared-range change; D-20 pending outage visible and still told to the next session, and last outage after restart; D-21 host alive past idle while held, and drain completing while held; D-26 resolver cases.

## No Analog Found

| Piece | Reason |
|-------|--------|
| Long-lived held connection (server route and client) | No streaming or held request exists; the `102` keepalive is the nearest part |
| Stable alias path for the running Node | Only a PATH walk exists, in `command-runner` |

## Metadata

**Search scope:** `src/{host-transport,host-client,host,bin,mcp-shim,cli,rulebook,query,command-runner}`, `scripts/`, `eslint.config.js`, `docs/reference/`
**Not done:** no tests or build were run; "will break" is from reading the assertions.
