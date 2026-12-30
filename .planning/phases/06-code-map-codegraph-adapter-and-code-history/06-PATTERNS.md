# Phase 6: Code Map, codegraph Adapter and Code History - Pattern Map

**Mapped:** 2026-12-29
**Files analyzed:** 40 new or modified files or file groups
**Analogs found:** 36 / 40

New file names are proposals taken from 06-RESEARCH.md. The planner may change them. All analogs are tracked files (`git ls-files`). Line numbers are those of the repository on the mapping date.

## File Classification

Blocks follow D-01: W worktrees, C Code Map and history, G codegraph, P planner and evaluation, S STE100, T TypeScript 7.

| New/Modified File | Block | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|---|
| `src/tenant/working-set.ts` (+test) | W | service | event-driven | `src/tenant/create.ts` 527-599, `src/tenant/idle.ts` | role |
| `src/tenant/create.ts` (mod) | W | service | event-driven | itself | - |
| `src/indexer/indexer.ts`, `worktrees.ts` (mod) | W | service | event-driven | itself | - |
| `src/fact-store/schema.ts` (mod: answer sets, built mark) | W | migration | CRUD | `schema.ts` 182-256 | exact |
| `src/code-map/{index,types,touch,ask,status}.ts` | C | service | request-response | `src/query/impact.ts`, `query.ts` | role |
| `src/code-map/routing.ts` | C | config | transform | `src/guide/tools.ts` 31-75 (typed table) | role |
| `src/code-map/alpha/adapter.ts` | C | service | request-response | `src/query/impact.ts` | role |
| `src/code-map/complete.ts` (D-15, MAP-19) | C | utility | file-I/O | `src/query/impact.ts` 36-37; `modules/typescript/queries/{refs,imports}.scm` | partial |
| pending content overlay (MAP-09): `src/guide/schema.ts`, `src/tenant/follower-overlay.ts` (mod) | C | service | transform | `follower-overlay.ts` | exact |
| history answers: `src/source-tree/{changes,walk}.ts` | C | service | batch / streaming | `src/source-tree/real.ts`, `worktrees.ts` (parser) | role |
| `src/command-runner/decide.ts` (mod: `log`, `rev-list --count`) | C | middleware | request-response | `decide.ts` 86-94, 213-269 | exact |
| `src/guide/ledger.ts` (mod: session start record) | C | store | CRUD | `ledger.ts` 151-180 | exact |
| `src/guide/{guide,tools,schema}.ts` (mod: `atlas_impact`, `atlas_history`) | C | route | request-response | itself | - |
| `src/command-runner/{spec,real,builtins,fake}.ts` (mod: `start(spec)`, host shape) | G | utility | streaming | `real.ts` stream, `builtins.ts` 75-84 | exact |
| `src/code-map/codegraph/host.ts` (child script) | G | service | streaming | `precise-resolver/typescript/worker.ts` | exact |
| `src/code-map/codegraph/protocol.ts` | G | model | streaming | `precise-resolver/typescript/protocol.ts` | exact |
| `src/code-map/codegraph/{client,adapter}.ts` | G | service | request-response | `precise-resolver/typescript/client.ts` 406-459 | exact |
| `src/code-map/codegraph/identity.ts` | G | utility | transform | `precise-resolver/typescript/identity.ts` 90-108 | role |
| `src/code-map/codegraph/install.ts`, integrity table | G | service | file-I/O | `src/fact-store/location.ts` 101 (`defaultCacheRoot`) | partial |
| CLI command `codegraph install` (`src/cli/`, `src/bin/compose.ts`) | G | route | request-response | `tool-commands.ts`, `compose.ts` 264-323 | exact |
| `src/code-map/shadow.ts` | G | service | batch | `tenant/create.ts` 637-647, 684-719 | partial |
| `src/metrics/{types,migrations,validate,store,report}.ts` (mod) | G | model | CRUD | `migrations.ts` 63-81 | exact |
| `scripts/codegraph-check.ts` (+test) (MAP-13) | G | utility | batch | `scripts/ci-scope.ts`, `schema-build.ts` + `schema-lib.ts` | role |
| `scripts/codegraph-e2e.test.ts` | G | test | file-I/O | `src/command-runner/hostile-repo.test.ts` | exact |
| `capability/atlas/{capability.json,fragment}` | P | config | file-I/O | none | none |
| `plan-brief` command; `src/code-map/brief.ts` | P | route / service | request-response | `tool-commands.ts`, `query/budget.ts` | role |
| `scripts/capability.test.ts` | P | test | file-I/O | `scripts/skills.test.ts` | partial |
| `scripts/commit-cases/*` (EVAL-05) | P | utility | batch | none (`scripts/eval/` is retired) | none |
| `scripts/` EVAL-01 floor and comparison | P | utility | batch | none | none |
| `scripts/ste100.test.ts` + inventory | S | test | transform | `scripts/skills.test.ts` | exact |
| `skills/*/SKILL.md`, `.claude/CLAUDE.md`, `okf/**`, strings in `src/guide/`, `src/query/tools.ts`, `src/hook-adapters/` | S | config | - | rewrite in place | - |
| `precise-resolver/typescript/worker-7.ts` | T | service | streaming | `worker.ts` | exact |
| `precise-resolver/typescript/{worker,compiler,relations,client}.ts` (mod) | T | service | transform | itself | - |
| `src/host/config.ts` (mod: `host.hookPortRange`, `codegraph.shadow`) | G, F | config | file-I/O | `config.ts` 56-80 | exact |
| `src/cli/{init,init-port}.ts` (mod) | F | utility | request-response | `init-port.ts` 12-42 | exact |
| `eslint.config.js`, `src/lint/boundaries.test.ts` (mod) | C | config | - | `eslint.config.js` 10-51 | exact |
| `scripts/working-set-e2e.test.ts`, `changes-e2e.test.ts` | W, C | test | event-driven | `scripts/host-resident-e2e.test.ts`, `test-helpers/` | role |
| `docs/reference/{cli,mcp,typescript-support,alpha-limitations}.md` | all | config | - | checked by `scripts/docs-reference.test.ts` | - |
| `docs/adr/{4,34,60,65}-*.md` dated amendments | all | config | - | existing amendments; append only | - |
| `package.json` `files` (lines 32-39: add the capability folder) | P | config | - | itself | - |

## Pattern Assignments

### `start(spec)` and the codegraph host shape
**Analogs:** `src/command-runner/spec.ts` 91-102, `real.ts` 225-334, `builtins.ts`.

The new handle sits beside `run` and `stream`:
```ts
export interface CommandRunner {
  run(spec: CommandSpec, ctx?: RunContext): Promise<CommandResult>;
  stream(spec: CommandSpec, ctx?: RunContext): CommandStream;
}
```
- Reuse `kill` with the pipe grace (`real.ts` 264-273) and the rule that only `run` gets a default timeout (`real.ts` 325-328).
- Add the shape as `compilerWorkerShape` does (`builtins.ts` 75-84): literal arguments, constructor throws on empty paths, built only at the composition root and injected in `makeRunner` (`src/bin/compose.ts` 343-355). The id constant follows `COMPILER_WORKER_ID` (`builtins.ts` 18).
- `matchShape` (`builtins.ts` 35-62) refuses any env key the shape does not list. The `GIT_CONFIG_KEY_n` pairs therefore need `gitConfigChannelAllowed` (`decide.ts` 183-211, private today) applied for this shape. ADR 4 gets a dated amendment.
- Each new method also goes into `fake.ts` and `contract.ts`.
- Only `real.ts` may import `node:child_process`.

### codegraph host, protocol, client
**Analogs:** `precise-resolver/typescript/{worker,protocol,client}.ts`.

Child loop (`worker.ts` 515-529): split on `\n`, cap the unterminated line, exit on stdin end.
```ts
process.stdin.on('end', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
```
- Errors leave the child as a fixed code and the class name only, never exception text (`worker.ts` 506-510).
- Protocol: `PROTOCOL_VERSION`, frozen limits, `z.strictObject` and `z.discriminatedUnion('t', ...)` on both ends (`protocol.ts` 15-60). The `init` message carries the project folder; argv does not.
- Client spawn (`client.ts` 406-459): an async queue is stdin, then `deps.runner.stream(spec, { repo })`, then `init` is pushed. Client header (`client.ts` 1-15) states the rules: one child per worktree, validated and size-capped lines, a protocol violation kills the child, stderr only classifies an abort.
- Constants in one frozen object with a test override (`client.ts` 50-71).
- One child per worktree database. Keep it under a memory share as `pool.ts` does.

### Git history: the `log` rule
**Analog:** `src/command-runner/decide.ts`.
- Do **not** add `log` to `GIT_ALLOWED_OPTIONS` (86-94). The generic loop (254-268) leaves every non-option token unchecked and refuses `--`.
- Follow the own-branch style in `matchGit`:
```ts
if (sub === 'merge-base') return rest.length === 2 && rest.every((id) => GIT_FULL_ID.test(id));
```
- Require `--no-ext-diff --no-textconv --no-show-signature` in the branch. Add `--count` to the `rev-list` set.
- The environment pins (128-133) already apply to every git spec. Build specs only with `gitSpec` and `listFilterNames` (`src/source-tree/real.ts` 17).
- Tests: extend `git-allowlist.test.ts`; `git-spec.test.ts` proves builder and gate agree.
- The walk reads with `stream`, in `src/source-tree/`. Parse `-z` output as `parseWorktreeList` does (`worktrees.ts` 16-48): split on NUL, ignore unknown fields.
- Naming: `src/host/history.ts` (header 1-14) is code *at* a commit. `src/host/changes.ts` also exists already, so check for a clash before using the name `changes`.

### Hostile repository test for the codegraph child and `log`
**Analog:** `src/command-runner/hostile-repo.test.ts` 39-60 and header. Marker scripts live beside the repository; commit before poisoning; a positive control proves that the poison fires unprotected. For `log`, add `log.showSignature` with `gpg.program`.

### `src/code-map/` (`touch`, `ask`, adapters)
**Analog:** `src/query/impact.ts` `runImpact` 326-419.
- Gather targets; accumulate `degraded` in a `Set`; keep the latest watermark; sort with `compareRanked`; render inside a closure; page with `pageItems`.
- Repository text goes only through `createCitations(ctx.nonce, ...)` into `untrusted_text`; names through `cleanField`.
- Top-line notes are fixed strings in `hints` (383-389). D-15 adds its line here.
- `UnknownWorktree` becomes `notIndexed()`; other errors are rethrown. A failed back-end is a gap, not a throw.
- Qualified names split on `.` (`impact.ts` 144), so the codegraph adapter converts `::` first.

### `atlas_impact`, `atlas_history`
**Analog:** `src/guide/tools.ts` 29-75. `history` currently appends `NOT_BUILT` (42). Descriptions are fixed strings in a `Record<Intent, ...>`. Add no tool name (D-13). Lines 52-53 exceed the STE100 limits. Argument schemas follow `src/query/tools.ts` 27-66 (`z.strictObject`, shared `common`, `.describe` on each field). Run `npm run schema:build` after a change to `askRequestSchema`.

### Pending content (MAP-09)
**Analog:** `src/tenant/follower-overlay.ts` 1-12 and 45-46.
```ts
export type Patch = ReadonlyMap<string, FileFacts | null>;
```
Feed caller content to the parse step in place of the disk read. The overlay lives for one request, never writes and takes no lease.

### Working Set
**Analog and change point:** `src/tenant/create.ts`.
- `warmStart` 527-535 and `beginIndexing` 541-561 act on all worktrees; `applyLease` 586-599 and line 737 call them.
- `idleRound` 684-719 refreshes every listed worktree; it checks `shouldYield()` before each step.
- Answer marks: `reconciling` and `stale` at 938-946 (D-05).
- Bounded wait: `startupGate` 568-583 (`clock.after`, one shared promise, cancel on close). Use this for the D-05 wait.
- Governor step wrapper: `attempt` 637-647.
- Indexer: `drop` 605-613 removes an unlisted overlay at once; `armIdle` 625-634 swallows errors with `.catch(ignore)` (folded todo).
- Inject the clock and git listing; test with `src/test-kit/fake-clock.ts`.

### Fact Store additions (MAP-18)
**Analog:** `src/fact-store/schema.ts` 182-256. Additive tables only, `CREATE TABLE IF NOT EXISTS`, `WITHOUT ROWID`, a comment that states why the data is derived. Such tables leave the schema version unchanged (209-213).

### Session start record
**Analog:** `src/guide/ledger.ts` 151-180. One function per schema step (`createVerdicts`, `addSessionRecords`); a later step only creates tables. Add step 4 and matching `Ledger` methods (interface 95-143) with a zod schema that names each stored field.

### Shadow counts
**Analog:** `src/metrics/types.ts` 5-60 (closed `as const` lists, no free text) and `migrations.ts` 63-81.
- Never edit a shipped migration. `rule_counts.metric` has a CHECK list, and its `'shadow'` value already means agreement of a shadow back-end (`ShadowEvent` in `src/metrics/types.ts`); nothing writes it yet. Extend that event; no migration is needed for it.

### Settings
**Analog:** `src/host/config.ts`.
```ts
host: z.strictObject({ hookPort: z.int().min(1024).max(65535).optional() }).optional(),
```
(line 77). Add `hookPortRange` with a `custom` refinement as at 50-52, and a `codegraph` strict object for `shadow`. `writeHookPortSetting` (287-298) keeps other `host` keys; test that the range survives. Repository settings are read elsewhere (`src/tenant/repo-config.ts`) and must not accept either key.

### Hook port draw
**Analog:** `src/cli/init-port.ts` 12-42: `HOOK_PORT_RANGE` (end exclusive; the new setting is inclusive), `HOOK_PORT_TRIES`, `pickHookPort` with test-only `draw` and `isFree`. It imports node built-ins only (adapter rule). Tests: `scripts/hook-port.test.ts`, `src/cli/init.test.ts`.

### CLI commands (`codegraph install`, `plan-brief`)
**Analogs:** `src/cli/tool-commands.ts` (header 1-11, `FLAGS` 21 onward: add `phase` once), `src/bin/compose.ts` 264-323.
```ts
const CLI_OWN_KINDS: ReadonlySet<string> = new Set(['allow', 'lang_list', 'lang_test', 'index_state']);
```
`install` joins this set (runs in the person's process, never MCP, hook or host). `plan-brief` goes through the resident host like other reads. `src/cli/` imports only `host-client`, so export new request builders there. Write through the injected `io`.

### STE100 test
**Analog:** `scripts/skills.test.ts`: header comment (12-17), repository root from `import.meta.url` (19-20), `skills/` read from disk, named limits (22-29), a table of `{ what, pattern }` rules (67-80). Read code strings by import, as it imports `TOOL_NAMES` (7-10). Add the new test to `DOCS_TESTS` in `scripts/ci-scope.ts` 15-36 if it reads `docs/` or `.planning/`; `okf/` and `skills/` are not documentation there (38-40).

### TypeScript 7 worker
**Analog:** `precise-resolver/typescript/worker.ts`: `loadCompiler` 86-95, `init` 97-122 (sampler before compiler load, project then bundled, `ready` with version and source), `cachingHost` 144-154 and `createEntry` 178-209 (6.x only; 7.x uses its own snapshot updates). Keep `protocol.ts` unchanged so `client.ts` serves both. The 7.x native child also needs memory accounting and a kill. Change points named by research: `compiler.ts` 57-70, `src/project-model/install.ts` 26-33.

## Shared Patterns

| Concern | Source | Apply to |
|---|---|---|
| Module boundary | `eslint.config.js` 10-51: add `code-map` to `MODULES`, give it production and test blocks; `src/lint/boundaries.test.ts` checks the list and takes `{group, what, at, code, expect}` cases (21-36, 50 onward). It opens SQLite only if added to `SQLITE_OWNERS` (55); it should not. | new module |
| Processes | `src/command-runner/real.ts` only | host, install (`npm`, `tar` need shapes), history |
| Fixed messages | `diagnostic(code, level, fixedText)`, as `config.ts` 108-113 and `decide.ts` 541-552; degraded codes in `src/facts/degraded.ts` | all new gaps |
| Untrusted text | `createCitations` / `cleanField` (`impact.ts` 359-378) | commit subjects, symbol names, brief |
| Validation | `z.strictObject` at each boundary | settings, protocol, tool args, adapter output |
| Scheduling | `governor.run({ tenant, class, cost }, work)` (`create.ts` 639, 828) | index, shadow (`maintenance`) |
| Docs drift | `scripts/docs-reference.test.ts` | each new command, flag, setting, code |

## No Analog Found

| File | Reason | Use |
|---|---|---|
| `capability/atlas/capability.json` and fragment | no capability manifest is tracked | 06-RESEARCH.md area E |
| `scripts/commit-cases/*` | the only past harness is the retired evaluation; do not extend or import it | ADR 60; research area I and T8 |
| EVAL-01 floor and comparison scripts | same | research area I |
| Download with integrity check (inside `install.ts`) | nothing fetches and verifies an archive today (`src/sdk/node/fetch.ts` was not examined) | research area A |

## Metadata

**Search scope:** `src/`, `scripts/`, `skills/`, `okf/`, `docs/reference`, `eslint.config.js`, `package.json`. Source was read with `codegraph node`. Memtrace tools were not available to this agent.
**Not examined:** `.claude/skills/` (links outside the repository).
**Pattern extraction date:** 2026-12-29
