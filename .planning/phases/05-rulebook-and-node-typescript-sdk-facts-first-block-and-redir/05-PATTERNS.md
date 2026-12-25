# Phase 5: Rulebook and Node/TypeScript SDK Facts: First Block and Redirect - Pattern Map

**Mapped:** 2026-12-23
**Files:** new and modified files implied by CONTEXT.md and RESEARCH.md. New file names are the research's proposals or this map's suggestions; the planner may rename them.
**Line numbers:** as of commit `d6c367d`. Read indexed source with `codegraph node -f <file> --offset <n> --limit <n>`.

## File Classification

Quality: **exact** (same role and data flow), **role** (same role), **partial** (only a sub-pattern carries over), **none**.

### SDK catalog (`src/sdk/` has no tracked file yet; it is already in `MODULES` and `SQLITE_OWNERS`)

| New/Modified File | Role | Data Flow | Closest Analog | Quality |
|---|---|---|---|---|
| `src/sdk/node/fetch.ts` (new) | service | request-response, file-I/O | `src/rulebook/profile/confirm.ts` (atomic write only) | partial |
| `src/sdk/node/parse.ts` (new) | utility | transform | `src/project-model/package-facts.ts` | partial |
| `src/sdk/typescript/*.ts` (new) | utility | file-I/O, transform | `src/project-model/package-facts.ts`; `src/precise-resolver/typescript/worker.ts` (compiler import) | partial |
| `src/sdk/lookup.ts`, `index.ts` (new) | service | CRUD | `src/rulebook/index.ts` (barrel) | partial |
| `src/fact-store/` catalog, rule and link tables (new file plus `schema.ts`) | model, migration | CRUD | `src/fact-store/schema.ts` | exact |
| `src/fact-store/contract.ts` or a catalog contract (modified/new) | test | CRUD | `src/fact-store/contract.ts`, `store.test.ts` | exact |

### Rulebook

| New/Modified File | Role | Data Flow | Closest Analog | Quality |
|---|---|---|---|---|
| `src/rulebook/bundle/*.ts` (new) | service | file-I/O | `src/rulebook/profile/status.ts`, `okf/frontmatter.ts` | role |
| `src/rulebook/okf/frontmatter.ts` (modified: bare `verified` mapping) | utility | transform | itself | exact |
| `src/rulebook/families/*.ts` (new) | config | transform | `src/rulebook/profile/concept.ts` (exported constants) | partial |
| `src/rulebook/uses/*.ts` (new) | utility | transform | `src/indexer/modules.ts`, `src/grammar-engine/types.ts`, `modules/typescript/queries/imports.scm` | partial |
| `src/rulebook/judge.ts` (new) | service | transform | `src/guide/tell.ts` (`decide`) | partial |
| `src/rulebook/apply.ts` (new) | service | file-I/O | `src/rulebook/profile/confirm.ts` | exact |
| `src/rulebook/profile/semver.d.ts` (modified: `intersects`) | config | - | itself | exact |

### Guide, host, surfaces

| New/Modified File | Role | Data Flow | Closest Analog | Quality |
|---|---|---|---|---|
| `src/guide/tell.ts`, `schema.ts`, `verdict.ts` (modified) | service, model | request-response | themselves | exact |
| `src/guide/ledger.ts` (modified) | store, migration | CRUD | itself; `src/metrics/migrations.ts` for additive steps | exact |
| `src/facts/degraded.ts` (modified if new codes) | model | - | itself | exact |
| `src/host/guide.ts` (modified) | service | request-response | itself | exact |
| `src/host/rules.ts` (new: request kinds) | controller | request-response | `src/host/profile.ts` | exact |
| `src/host/config.ts` (modified: shared rules folder, linter off switch) | config | file-I/O | itself | exact |
| `src/host/` catalog build and recheck (new) | service | batch, event-driven | none for a periodic network recheck | none |
| `src/hook-adapters/claude-code.ts`, `claude-code-output.ts` (modified) | adapter | request-response | itself | exact |
| `src/hook-adapters/codex.ts` (new) | adapter | request-response | `src/hook-adapters/claude-code.ts` | exact |
| `src/hook-adapters/patch.ts` (new) | utility | transform | none | none |
| `src/bin/hook-command.ts` (modified) | controller | request-response | itself | exact |
| `src/bin/gsd-atlas-host.ts`, `src/host-transport/hook-route.ts` | route | request-response | existing wiring | exact |
| `src/command-runner/builtins.ts` (modified: ESLint shape) | middleware | - | `compilerWorkerShape` | exact |
| `src/command-runner/eslint-worker.ts` or similar (new) | service | batch | `src/precise-resolver/typescript/worker.ts`, `worker-url.ts`, `protocol.ts` | role |
| `src/command-runner/decide.ts`, `git-spec.ts` (modified: hooks-path read) | middleware | - | themselves | exact |
| `src/source-tree/types.ts`, `real.ts`, `fake.ts`, `contract.ts` (modified: staged list, read by blob) | service | file-I/O | `readMany`, `listTree` | exact |
| `src/cli/rules.ts` (new) | controller | request-response | `src/cli/profile.ts` | exact |
| `src/cli/check.ts`, git-hook install (new) | controller | batch, file-I/O | `src/cli/profile.ts`; `src/cli/init-hooks.ts` (marked entries) | role |
| `src/cli/tool-commands.ts`, `index.ts`, `exit.ts` (modified) | route, config | request-response | themselves | exact |
| `src/cli/init-hooks.ts`, `init-targets.ts`, `init.ts` (modified: more Claude events, Codex `hooks.json`) | config | file-I/O | `init-hooks.ts` | exact |
| `src/metrics/migrations.ts`, `types.ts`, `validate.ts`, `store.ts` (modified) | migration, model | CRUD | migration 2 (ratings) | exact |

### Tests, schemas, CI, docs, records

| New/Modified File | Role | Closest Analog |
|---|---|---|
| `scripts/rules-e2e.test.ts`, `diff-check-e2e.test.ts`, `check-e2e.test.ts` (new) | test | `scripts/host-hook-e2e.test.ts`, `scripts/test-helpers/fixture-repo.ts` |
| `scripts/verdict-parity.test.ts`, `host-hook-e2e.test.ts` (modified) | test | themselves |
| `scripts/package.test.ts` plus a tracked-files check (modified/new) | test | `scripts/package.test.ts` |
| `scripts/ci-config.test.ts`, `.github/workflows/ci.yml` (modified) | test, config | themselves |
| `src/hook-adapters/codex.test.ts`, `__fixtures__/codex/*` (new) | test | `claude-code.test.ts`, `__fixtures__/claude-code/*` |
| `schemas/gsd-atlas-verdict.schema.json`, `gsd-atlas-guide.schema.json` | config | generated by `scripts/schema-build.ts`; never hand-edited |
| `README.md`, `docs/how-to/*`, `docs/reference/*`, `docs/explanation/*` | docs | existing pages; `scripts/docs-reference.test.ts`; skill `writing-docs-with-diataxis` (D-43) |
| `docs/adr/{4,31,32}-*.md`, plus 33 or 7 | docs | dated amendment at the end; status lines untouched |
| `okf/atlas/exceptions/<id>.md` for this repository's `node:sqlite` use | config | written by the person command, not by hand in a plan |

## Pattern Assignments

### `src/rulebook/apply.ts` (service, file-I/O) and person commands

**Analog:** `src/rulebook/profile/confirm.ts`

Imports (lines 6-13): `node:` built-ins first, then `../../facts/index.ts` (cross-module only through `index.ts`), then relative files with `.ts` extensions; `import type` separate.

Refusals are values with fixed reason codes (lines 111-118):
```typescript
export interface ProfileRefusal {
  readonly ok: false;
  readonly code: 'not_permitted' | 'bad_request';
  /** A fixed code. Never repository text. */
  readonly reason: ProfileRefusalReason;
}
```

Every check before any write (lines 212-220):
```typescript
if (input.origin !== 'cli') return refuse('not_permitted', 'not_a_person');
if (!input.previewSha256) return refuse('not_permitted', 'no_preview');
...
if (!matches(input.humanId, HUMAN_ID)) return refuse('bad_request', 'invalid_human_id');
...
if (preview.sha256 !== input.previewSha256) return refuse('not_permitted', 'stale_preview');
```

- `HUMAN_ID` at line 87.
- `createRepositoryWriter` (lines 33-71) confines writes to the repository (temp file, sync, rename). Reuse it for exceptions, lowerings and approvals. It refuses paths outside the repository, so a business folder cannot be written through it.
- An existing unreadable file is never overwritten (lines 160-167).

### `src/rulebook/bundle/*.ts` (service, file-I/O)

**Analogs:** `src/rulebook/profile/status.ts`, `src/rulebook/okf/frontmatter.ts`

Status is read from the concept, never thrown (`status.ts` lines 70-88):
```typescript
if (frontmatter['type'] !== PROFILE_CONCEPT_TYPE) return no('unreadable');
if (!isCurrentHumanVerification(frontmatter)) return no('no_current_human_verification');
...
  confirmation['content-sha256'] !== contentHash(profile, inputsSha256)
) {
  return no('edited_after_confirmation');
}
const shaped = PROFILE_SHAPE.safeParse(profile);
```

- `parseConcept` returns `{ error }` (`frontmatter.ts` 22-40); `renderConcept(frontmatter, body, source)` rewrites only changed keys (76-81). Use it for lifecycle writes (RULE-11).
- Gap to fix, lines 49-57: `if (Number.isNaN(generated) || !Array.isArray(verified)) return false;` rejects a bare `verified` mapping.
- Shapes read from files use `z.looseObject` (`status.ts` 42-59).
- Files are read through `ProjectFs`; the host adapter is `projectFs(repo)` (`src/host/profile.ts` 62-72). `ProjectFs` has `readText` and `exists` only. Listing a bundle folder needs `SourceTree.listDirectory` (`src/source-tree/types.ts` 280; regular files, one level).
- `rulebook` is compiler-free (`eslint.config.js` 86-89).

### `src/rulebook/uses/*.ts` (utility, transform)

**Analogs:** `src/indexer/modules.ts` 68-85 (lazy, memoised module load), `src/grammar-engine/types.ts` 12-19 (`GrammarInput`).

```typescript
async function loadModule(entry: ModuleEntry): Promise<Loaded> {
  const read = readModuleInputs(entry.dir);
  if (!read.ok) throw new ModuleUnreadable(...);
  const grammar = await options.engine.load(read.input);
```
A failed load is removed from the memo map so a later call retries (lines 80-82).

- `GrammarInput.queries` has only `tags?`, `refs?`, `imports?`. Rulebook-owned queries must go in those slots on a second load of the same wasm.
- Capture style: `modules/typescript/queries/imports.scm` (one pattern per binding; matches merged by statement span).
- No analog for scope, shadowing or guard analysis.

### `src/rulebook/judge.ts` (service, transform)

**Analog:** `src/guide/tell.ts` 52-70 (a pure decision over injected ports). Classification of new versus old findings and the `unchecked` reasons have no analog. Test with the recording runner (`src/command-runner/fake.ts`) and assert `starts` is empty for the `fast` lane.

### `src/guide/tell.ts`, `schema.ts`, `verdict.ts`

The seam `judge` plugs into (`tell.ts` 52-59):
```typescript
function decide(deps: GuideDeps, event: TellEvent, stale: boolean): Verdict {
  const { status, advising_only } = deps.profileStatus(event.session.worktree);
  const profile = { status, advising_only };
  const degraded: DegradedCode[] = ['no_rules'];
```
`tell` (72-93) does not await between the second `ledger.get` and `put`. Keep that: do the async work (judging) where `isStale` is awaited, or re-read the ledger after it.

Block shape (`verdict.ts` 56-61); add new fields as optional on `z.object`, never `strictObject` (lines 8-12):
```typescript
const blockFields = {
  rule: ruleRefSchema,
  approved_way: approvedWaySchema,
  facts: z.array(citedFactSchema).min(1),
  profile: profileStatusSchema,
};
```
`schema.ts`: `BUILT_INTENTS` line 22 (add `check`; the host's back-ends are typed by it), `askRequestSchema` 56-66 and `eventFields` 68-75 are strict objects (add `base` and `changes` as optional). Then run `npm run schema:build`.

New degraded codes go at the end of `DEGRADED_CODES` (`src/facts/degraded.ts` 17-38), with a comment; `docs-reference.test.ts` checks them.

### `src/guide/ledger.ts` (store, migration)

The only upgrade step drops the table (lines 63-77):
```typescript
if (found === SCHEMA_VERSION) return;
db.transaction(() => {
  if (version() >= SCHEMA_VERSION) return;
  db.exec('DROP TABLE IF EXISTS verdicts');
  ...
  db.pragma('user_version', SCHEMA_VERSION);
});
```
Version 3 must not reuse this path for a version 2 file. Guard the drop with `found < 2` and add tables beside it, or take the stepwise `migrate` shape of `src/metrics/migrations.ts` 85-99. Keep the `newer schema` throw (60-62) and the first-put-wins insert (`ON CONFLICT DO NOTHING`, 99-102).

### `src/host/guide.ts`

Line 36, add `stop` and `after_action`:
```typescript
const DECIDED_EVERY_TIME: ReadonlySet<EventKind> = new Set(['session_start', 'before_compaction']);
```
`fromRoot` (180-188) turns caller paths into root-relative ones. Repository resolution is cached per `.git` entry (291-309) because a hook runs before every edit.

### `src/host/rules.ts` (new) and `check` requests

**Analog:** `src/host/profile.ts`. The CLI is an adapter, so every new command is a host request kind.

```typescript
export const PROFILE_KINDS = ['profile_preview', 'profile_confirm', 'profile_status'] as const;
export const isProfileKind = (kind: string): kind is ProfileKind => ...;
```
Order in `handleProfile` (74-101): refuse non-`cli` origin before reading arguments (75), strict zod per kind (40-44, 76-77), resolve repository (`not_a_repo`, 80), call the Rulebook, wrap with `okEnvelope('gsd-atlas.<name>/1', ...)`.

### `src/host/config.ts`

`USER_CONFIG_SCHEMA` (54-76) is a `z.strictObject`; add a key in the same style:
```typescript
providers: z.strictObject({ disabled: z.array(z.string()).optional() }).optional(),
```
`absolutePath` exists for the folder. A refused file is ignored whole with `user_config_ignored` (104-105), so business rules must then be reported `unchecked`. The linter switch can be an id in `providers.disabled`.

Repository config: `src/tenant/repo-config.ts` 63-80 already ignores everything but `adrDirs`; add a test only.

### `src/cli/rules.ts`, `check.ts` (controller, request-response)

**Analog:** `src/cli/profile.ts`

Terminal check before anything is sent (224-227):
```typescript
if (io.isTTY !== true || io.stdoutIsTTY !== true || io.prompt === undefined) {
  io.stderr.write(NEEDS_TERMINAL);
  return EXIT_USAGE;
}
```
Then preview, show on stderr, prompt for the id, send with `sha256` and `human_id` (229-262). Empty id writes nothing (251-254).

- Imports: only `../host-client/index.ts`, `./exit.ts`, `./text.ts`, zod.
- Print repository values with `show`, `oneLine`, `visible`.
- Command table entry shape: `tool-commands.ts` 279-287 (`name`, `kind`, `request`, `positional`, `flags`, `usage`). New flags go in `FLAGS` (21-35 onward).
- `resolveCommand` hard-codes two-word names (308): `const words = first === 'lang' || (first === 'profile' && second === 'confirm') ? 2 : 1;`. Extend it for `rules allow|lower|approve|refresh` and `git-hook install`.
- Dispatch: `src/cli/index.ts` around 289 (`switch (command.kind)`), profile branch 331-337.

Exit codes (`exit.ts` 11-14, 32-37): 0 to 3 are taken. `exitCodeFor` is a pure function of diagnostic codes, so add codes 4 and 5 as constants with their own code sets, and add a `check` precedence test in `src/cli/exit.test.ts`.

### `src/hook-adapters/claude-code.ts`, `claude-code-output.ts`, `codex.ts`

Untrusted payloads as loose objects (21-34); the adapter imports only `../host-client/index.ts`:
```typescript
const common = { session_id: text, cwd: text.refine((value) => path.isAbsolute(value)), agent_id: z.string().optional() };
```
Fail open (189-190, 201-209):
```typescript
const SILENT: HookReply = { status: 200, body: '' };
```
Deny, never allow (139-143):
```typescript
return output(blockText(verdict), (reason) => ({ hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason }));
```
Changes needed:
- Lines 39-41 pass only the replacement fragment; send the edit operations instead.
- `blockText` (128-137) writes the rule first; reorder for D-30. Keep `output`/`cut` (103-121) for the size limit.
- `handle` answers only `pre-tool-use` (215); add the new event routes.
- `claudeHookOutputSchema` (`claude-code-output.ts` 8-18) is strict and refuses a top-level `decision` and `systemMessage`. Stop and PostToolUse outputs require widening this model and its comment.
- Event identity and replay: `identity` (47-72); give Codex its own surface constant.
- `bin/hook-command.ts`: the `HOOKS` map (40-43) is typed to `ClaudeCodeEventName`; payload reading is capped (48-62); every failure exits 0 (77-85). Codex command hooks follow this. The git pre-commit path must not reuse the always-0 rule.

Tests: `claude-code.test.ts` 11-39 (`fixture`, `fakeHost`, `accepted`); hand-written JSON under `__fixtures__/claude-code/`.

### `src/cli/init-hooks.ts` (and Codex `hooks.json`)

```typescript
{ event: 'PreToolUse', matcher: 'Write|Edit|MultiEdit', kind: 'http', name: 'pre-tool-use' },   // line 24
```
Own entries are recognised by regex (59-63):
```typescript
const OUR_URL = /^http:\/\/127\.0\.0\.1:\d+\/hooks\/claude-code\/pre-tool-use$/;
const OUR_COMMAND = /^'(?:[^']|'\\'')*' '((?:[^']|'\\'')*)' hook (?:session-start|pre-compact)$/;
```
Extend both for new events, or uninstall leaves entries behind. `withoutAtlas` (113-127) keeps other tools' hooks: copy it for the Codex JSON file. No `onFailure`. `HOOK_TIMEOUTS_S` line 30. The Codex target today is `config.toml` only (`init-targets.ts` 679-689); `hooks.json` is a second file for that agent.

### `src/command-runner/` ESLint worker and git read

Shape (`builtins.ts` 74-83); argument count is fixed (37), so data goes on stdin:
```typescript
return {
  id: COMPILER_WORKER_ID,
  executable: options.execPath,
  args: [{ pattern: '--max-old-space-size=[0-9]{1,6}' }, { literal: options.workerPath }],
  env: { GSD_ATLAS_WORKER: '^1$' },
};
```
Register it where the compiler shape is: `src/host/host.ts` 119-121 (`builtinShapes`) and `src/bin/compose.ts`. Locate the file as `worker-url.ts` 9-17 does (`.ts` in source, `.js` in the package). Worker guard: `worker.ts` 60. Protocol: newline JSON, strict zod, size caps, messages never quote input (`protocol.ts` 1-44). Never forward worker stderr. The `client.ts` pooling and memory budget is more than a one-shot lint needs; set an explicit timeout.

Git: `gitSpec` pins `core.hooksPath` to the null device (`git-spec.ts` 154-159). Allowed options are a closed map (`decide.ts` 81-89):
```typescript
['rev-parse', new Set(['--verify', '--quiet', '--git-common-dir'])],
```
A change here needs tests in `decide.test.ts` and `git-allowlist.test.ts`, and an ADR 4 amendment.

### `src/source-tree/` (service, file-I/O)

`readMany` (`types.ts` 301-309: size check, then `cat-file --batch`, with per-path diagnostics) is the shape for staged blobs. Every new method goes in the interface, `real.ts`, `fake.ts` and `contract.ts`. `read(commit, path)` (288) already serves base content.

### `src/fact-store/` tables (model)

`schema.ts` 45-72: additive `CREATE TABLE IF NOT EXISTS` inside `db.exec`, `WITHOUT ROWID` for composite keys, a `stale INTEGER NOT NULL DEFAULT 0` column. `SCHEMA_VERSION` (17) rises only for a change that needs a rebuild, because it deletes and recreates the store.

Conformance: `contract.ts` runs one case list per driver (`withStore` 42-60); `store.test.ts` 16-17:
```typescript
defineFactStoreContract('node:sqlite', 'node:sqlite');
defineFactStoreContract('better-sqlite3', 'better-sqlite3');
```
A machine-level catalog database needs its own open function and contract cases. There is no analog for a second database inside `fact-store`.

### `src/metrics/` (migration, model)

Append version 3 to `MIGRATIONS`; never edit 1 or 2. Constrain columns as migration 2 does (`migrations.ts` 39-61):
```typescript
scope      text    not null check (scope in ('answer', 'feature', 'session')),
```
Closed lists in `types.ts` (14-39, `as const`); `validate.ts` (16-23) accepts only exact shapes, so add the new event kind there. Test on both drivers (`metrics.test.ts` 30).

### `src/sdk/` (service, utility)

No network code exists, so follow RESEARCH.md Pattern 7 for fetch. Carry over:
- `package-facts.ts` 33-50: untrusted JSON becomes a value, `'unreadable'` or `undefined`, with a sha256 and the source file as evidence.
- Atomic replace as `confirm.ts` 53-62.
- Inject `fetch` and the clock (`Clock` from `facts`; `FakeClock` from `test-kit`), as `LedgerOptions` does.
- `sdk` may import the compiler; `rulebook` may not. Only type and parse APIs are needed, run in the host, never in `judge`.

## Test-Side Analogs (test first)

| Area | Analog | What to copy |
|---|---|---|
| Fact store conformance | `src/fact-store/contract.ts`, `store.test.ts` | cases per driver, `makeTempDir`, `FakeClock` |
| Ledger | `src/guide/ledger.test.ts` 23-31 | `setup(t)`, reopen for restart survival, `dir.adopt` |
| Metrics migration | `src/metrics/metrics.test.ts` 30-47 | both drivers, event builder |
| Host and hook e2e | `scripts/host-hook-e2e.test.ts` 54-92 | isolated HOME, user dir and port, `serveResidentHost`, recording runner, `t.after` stop |
| CLI and fixture repos | `scripts/test-helpers/fixture-repo.ts` | real git repositories, `cli(args)`; `createTempGitRepo` from `test-kit` |
| Verdict parity | `scripts/verdict-parity.test.ts` | one host, several surfaces, distinct event ids |
| Person commands e2e | `scripts/profile-cli-e2e.test.ts`, `src/cli/profile.test.ts` | terminal and prompt injection |
| Boundaries | `src/lint/boundaries.test.ts` 12-40 | no new top-level `src/` folder is expected, so `MODULES` stays; add a case only if a boundary changes |
| Package (SDK-07) | `scripts/package.test.ts` 50-64, 190-218 | `ensureBuild`, walk `dist/`; the pack and install section starts at 220 |
| Docs | `scripts/docs-reference.test.ts` 9-21 | reads `COMMANDS`, `FLAGS`, `DEGRADED_CODES` |
| CI workflow | `scripts/ci-config.test.ts` | line-oriented assertions: `timeout-minutes`, OS matrix; pin actions by commit as `ci.yml` does; a non-required job for D-42 |

## Shared Patterns

| Concern | Source | Apply to |
|---|---|---|
| Untrusted input is data; failure is a value, never a throw | `frontmatter.ts` 22-40, `repo-config.ts` 44-61 | bundle loader, patch parser, downloaded JSON, hook payloads |
| Fixed reason codes; never echo repository or caller text | `confirm.ts` 111-118, `tell.ts` 30-35 | refusals, diagnostics, `unchecked` reasons |
| Fail open at agent hooks | `claude-code.ts` 189-209, `hook-command.ts` 77 | both adapters; not CI |
| Person-only by origin, checked in CLI and host | `profile.ts` (cli) 224-227, `profile.ts` (host) 75 | allow, lower, approve |
| Envelopes | `okEnvelope`, `failEnvelope`, `diagnostic` from `facts`; `errorEnvelope` from `query` | host request kinds |
| Module rules | `eslint.config.js`: `index.ts` only across modules, `child_process` only in `command-runner`, SQLite only through `src/sqlite` | all new files |
| Strip control characters from quoted text | `cleanField` (imported in `src/host/guide.ts` 17) | rule and note text in block messages |

## No Analog Found

| File or concern | Reason | Use |
|---|---|---|
| Catalog download, conditional refetch | no production `fetch` | RESEARCH.md Pattern 7 |
| Periodic background recheck in the host | no periodic network task found | Pattern 7; injected clock |
| `src/hook-adapters/patch.ts` | no patch parser | Pattern 8 |
| Version-range union and absent ranges | only floor and line logic in `propose.ts` | Pattern 2 |
| Guard and scope analysis | grammar tier stores no receivers or globals | Patterns 3, 4 |
| Diff-based finding comparison, repeat counting, Stop hold | ledger keeps verdicts only | Pattern 5 |
| Git pre-commit installation | no git hook code; `init-hooks.ts` covers only agent settings | D-09, Pattern 7 |

## Metadata

**Analog search scope:** `src/`, `scripts/`, `modules/*/queries`, `eslint.config.js`, `package.json`, `.github/workflows/`
**Early stop:** analogs were read in part; only the cited ranges were checked.
