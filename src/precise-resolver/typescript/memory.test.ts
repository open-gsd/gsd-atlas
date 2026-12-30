/**
 * Bounded compiler memory (plan 03-27, D-21, D-22, TSM-05): the worker's own RSS sampler ends a process past its limit even
 * when its main thread is blocked, the parent maps every way a worker can die to `memory_budget` or `resolver_failed`, and a
 * project that was stopped for memory is not retried on every query. Real workers and the real compiler throughout; the
 * only scripted parts are the fixture that spins and a project compiler that kills itself.
 *
 * With TypeScript 7 nearly all memory is in the native program the compiler package starts (plan 06-25): those cases use
 * the installed 7.1, and script the process list only where a case needs sizes of its own.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import type { TestContext } from 'node:test';
import { COMPILER_WORKER_ID, PROCESS_LIST_ID, allowAll, compilerWorkerShape, createAsyncQueue, createRealRunner, createRecordingRunner, processListShape } from '../../command-runner/index.ts';
import type { CommandRunner, CommandSpec } from '../../command-runner/index.ts';
import { PROTOCOL_VERSION, ResolverFailure } from '../../facts/index.ts';
import type { Envelope, OverlaySnapshot, PreciseFacts, RefSiteKey, ResolutionContext, ResolvedEdge, ResolverNotice, SymbolLookup } from '../../facts/index.ts';
import { createGrammarEngine } from '../../grammar-engine/index.ts';
import { createHost } from '../../host/index.ts';
import { createManualEventSource } from '../../indexer/index.ts';
import { FakeClock, createTempGitRepo, installTypeScript7, installTypeScript7Program, makeTempDir, realPath } from '../../test-kit/index.ts';
import { PROGRAM_EVICT_FRACTION, createMemoryBudget } from './budget.ts';
import { bundledCompilerDir, createResolverMemory, createTypeScriptResolver, createTypeScriptTier, resolveWorkerPath } from './index.ts';
import { createWorkerPool } from './pool.ts';
import type { PoolWorker } from './pool.ts';
import type { PreciseTier, TypeScriptResolver, TypeScriptResolverDeps, TypeScriptTierTuning, WireEvent } from './index.ts';

const WORKER = resolveWorkerPath();
const SPIN_FIXTURE = path.join(import.meta.dirname, '__fixtures__', 'spin-alloc-worker.ts');
const MODULES = path.resolve(import.meta.dirname, '..', '..', '..', 'modules');
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The exact worker shape, and a record of every worker the runner was asked to start. */
interface CountingRunner extends CommandRunner {
  readonly workers: CommandSpec[];
}

/** The shapes a composition root builds for this system: the compiler worker, and on macOS the process list. */
const productionShapes = () => [
  compilerWorkerShape({ execPath: process.execPath, workerPath: WORKER }),
  ...(process.platform === 'darwin' ? [processListShape()] : []),
];

function countingRunner(): CountingRunner {
  const inner = createRealRunner({ builtinShapes: productionShapes() });
  const workers: CommandSpec[] = [];
  const note = (spec: CommandSpec): void => {
    if (spec.builtinId === 'typescript-resolver') workers.push(spec);
  };
  return {
    workers,
    run: (spec, ctx) => {
      note(spec);
      return inner.run(spec, ctx);
    },
    stream: (spec, ctx) => {
      note(spec);
      return inner.stream(spec, ctx);
    },
  };
}

const TSCONFIG = JSON.stringify({ compilerOptions: { module: 'nodenext', moduleResolution: 'nodenext', strict: true, target: 'es2022' }, include: ['src'] }, null, 2);
const LIB = 'export function compute(n: number): number {\n  return n + 1;\n}\n';
const USER = "import { compute } from './lib.cjs';\n\nexport function run(): number {\n  return compute(1);\n}\n";
const FIXTURE: Readonly<Record<string, string>> = { 'tsconfig.json': TSCONFIG, 'src/lib.cts': LIB, 'src/user.cts': USER };

const span = (startLine: number, startColumn: number, endLine: number, endColumn: number) => ({ startLine, startColumn, endLine, endColumn });
const NO_OVERLAY: OverlaySnapshot = { id: 'overlay-1', pathToHash: new Map() };
const contextOf = (id: string): ResolutionContext => ({ id, configHashes: [] });
const everything: SymbolLookup = {
  find: async () => [],
  // `compute` of LIB, as the grammar tier stores it: the declaration without its `export`, to the closing brace.
  findIn: async (p, name) => [{ repo: 'r', path: p, qualifiedName: name, kind: 'function', span: span(0, 7, 2, 1) }],
};
/** `compute(1)` in `src/user.cts`: row 3 (0-based), column 9. */
const SITE: RefSiteKey = { path: 'src/user.cts', span: span(3, 9, 3, 16), name: 'compute' };

function factsFor(compiler: PreciseFacts['compiler'] = { source: 'bundled', version: '6.0.3', reason: 'no project compiler', case: 'none' }): PreciseFacts {
  return {
    ownerOf: (p) => (/\.[cm]?[jt]sx?$/.test(p) ? 'tsconfig.json' : undefined),
    requiresOwner: (p) => /\.(?:[cm]?ts|tsx)$/.test(p),
    compiler,
    configs: ['tsconfig.json'],
  };
}

function writeProject(files: Readonly<Record<string, string>>): { readonly dir: string; cleanup(): void } {
  const tmp = makeTempDir();
  const dir = realPath(tmp.path);
  for (const [rel, text] of Object.entries(files)) {
    const target = path.join(dir, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  }
  return { dir, cleanup: () => tmp.cleanup() };
}

const cleanups: Array<() => void | Promise<void>> = [];
after(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
});

function resolverFor(dir: string, runner: CommandRunner, deps: Partial<TypeScriptResolverDeps> = {}, facts: PreciseFacts = factsFor()): TypeScriptResolver {
  const resolver = createTypeScriptResolver({ runner, worktree: dir, project: () => facts, ...deps });
  cleanups.push(() => resolver.close());
  return resolver;
}

/** One read through the scoped call: the edges, or the typed failure it ended with. */
async function readOnce(
  resolver: TypeScriptResolver,
  contextId = 'ctx-1',
  facts: PreciseFacts = factsFor(),
): Promise<{ readonly edges: ResolvedEdge[]; readonly notices: ResolverNotice[]; readonly failure: ResolverFailure | undefined }> {
  const edges: ResolvedEdge[] = [];
  const notices: ResolverNotice[] = [];
  try {
    for await (const item of resolver.resolveScoped(facts, NO_OVERLAY, contextOf(contextId), [SITE], everything)) {
      if ('kind' in item && item.kind === 'notice') notices.push(item);
      else edges.push(item as ResolvedEdge);
    }
  } catch (error) {
    if (error instanceof ResolverFailure) return { edges, notices, failure: error };
    throw error;
  }
  return { edges, notices, failure: undefined };
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function waitGone(pid: number, timeoutMs = 8000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (alive(pid)) {
    assert.ok(Date.now() < until, `process ${String(pid)} is still alive`);
    await sleep(50);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The sampler thread, alone.

describe('the RSS sampler thread (OQ2, research Pitfall 4)', () => {
  it('sampler ends a spinning worker: the main thread never yields, the process is gone quickly, the marker line is on stderr', async () => {
    // The fixture is started as the exact worker shape, through the runner, like every other process.
    const runner = createRealRunner({ builtinShapes: [compilerWorkerShape({ execPath: process.execPath, workerPath: SPIN_FIXTURE })] });
    const input = createAsyncQueue<string>();
    const stream = runner.stream(
      {
        executable: process.execPath,
        args: ['--max-old-space-size=512', SPIN_FIXTURE],
        builtinId: COMPILER_WORKER_ID,
        env: { GSD_ATLAS_WORKER: '1' },
        cwd: import.meta.dirname,
        stdin: input,
        maxStdoutBytes: 1_000_000,
      },
      { repo: import.meta.dirname },
    );
    let spinningAt = 0;
    let pid: number | undefined;
    const reading = (async () => {
      const decoder = new TextDecoder();
      for await (const chunk of stream.stdout) {
        const match = /spinning ([0-9]+)/.exec(decoder.decode(chunk));
        if (match !== null && spinningAt === 0) {
          spinningAt = Date.now();
          pid = Number(match[1]);
        }
      }
    })();
    input.push('80 50\n');
    // A guard so a sampler that failed cannot leave a runaway allocator behind.
    const guard = setTimeout(() => {
      stream.kill();
    }, 20_000);
    const result = await stream.result;
    const endedAt = Date.now();
    clearTimeout(guard);
    await reading;
    const stderr = new TextDecoder().decode(result.stderr);
    assert.match(stderr, /^GSD_ATLAS_MEMORY_LIMIT rss=[0-9]+ limit=83886080$/m, stderr);
    if (process.platform === 'win32') assert.notEqual(result.exitCode, 0);
    else assert.equal(result.signal, 'SIGKILL', `signal ${String(result.signal)} code ${String(result.exitCode)}`);
    assert.ok(spinningAt > 0 && pid !== undefined, 'the fixture reported that it was spinning');
    assert.ok(endedAt - spinningAt < 1000, `the process lived ${String(endedAt - spinningAt)} ms after it started spinning`);
    assert.equal(alive(pid), false, 'no orphan after a kill');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The client's mapping of every way a worker can end.

describe('the client maps how a worker ended (TSM-05)', () => {
  it('sampler limit below the compiler itself is memory_budget, with the sampler running and the process reaped', async () => {
    const project = writeProject(FIXTURE);
    cleanups.push(() => project.cleanup());
    const runner = countingRunner();
    const resolver = resolverFor(project.dir, runner, { rssLimitMb: 60, sampleMs: 50 });
    const { edges, failure } = await readOnce(resolver);
    assert.equal(edges.length, 0);
    assert.equal(failure?.degradedCode, 'memory_budget', String(failure?.message));
    assert.equal(runner.workers.length, 1);
    assert.equal(resolver.info(), undefined, 'the worker that ended is not reported as running');
  });

  it('heap flag abort is memory_budget: V8 ends the process by itself, with no sampler', async () => {
    const project = writeProject(FIXTURE);
    cleanups.push(() => project.cleanup());
    const runner = countingRunner();
    const resolver = resolverFor(project.dir, runner, { heapMb: 16, rssLimitMb: null });
    const { failure } = await readOnce(resolver);
    assert.equal(failure?.degradedCode, 'memory_budget', String(failure?.message));
    const [spec] = runner.workers;
    assert.deepStrictEqual(spec?.args.slice(0, 1), ['--max-old-space-size=16']);
  });

  it('external kill is resolver_failed: a SIGKILL that left no marker is a crash, not a memory stop', async () => {
    const code = [
      `const ts = require(${JSON.stringify(path.join(bundledCompilerDir(), 'lib', 'typescript.js'))});`,
      "const patched = () => { process.kill(process.pid, 'SIGKILL'); };",
      "module.exports = new Proxy(ts, { get: (target, name) => (name === 'createProgram' ? patched : target[name]) });",
      '',
    ].join('\n');
    const project = writeProject({
      ...FIXTURE,
      'node_modules/typescript/package.json': JSON.stringify({ name: 'typescript', version: '6.0.2', main: './lib/typescript.js' }),
      'node_modules/typescript/lib/typescript.js': code,
    });
    cleanups.push(() => project.cleanup());
    const facts = factsFor({ source: 'project', version: '6.0.2', dir: 'node_modules/typescript', case: 'project-6' });
    const runner = countingRunner();
    const resolver = resolverFor(project.dir, runner, {}, facts);
    const { failure } = await readOnce(resolver, 'ctx-1', facts);
    assert.equal(failure?.degradedCode, 'resolver_failed', String(failure?.message));
    // A crash is retried by the next read: it is not a memory stop and must not latch.
    const again = await readOnce(resolver, 'ctx-1', facts);
    assert.equal(again.failure?.degradedCode, 'resolver_failed');
    assert.equal(runner.workers.length, 2);
  });

  /** A project compiler that writes `line` to stderr and then ends as V8's FatalOOM does (Windows has no SIGTRAP to send). */
  async function failureAfterTrap(line: string): Promise<ResolverFailure | undefined> {
    const code = [
      `const ts = require(${JSON.stringify(path.join(bundledCompilerDir(), 'lib', 'typescript.js'))});`,
      "const fs = require('node:fs');",
      `const patched = () => { fs.writeSync(2, ${JSON.stringify(`\n#\n# ${line}\n#\n`)}); process.kill(process.pid, process.platform === 'win32' ? 'SIGKILL' : 'SIGTRAP'); };`,
      "module.exports = new Proxy(ts, { get: (target, name) => (name === 'createProgram' ? patched : target[name]) });",
      '',
    ].join('\n');
    const project = writeProject({
      ...FIXTURE,
      'node_modules/typescript/package.json': JSON.stringify({ name: 'typescript', version: '6.0.2', main: './lib/typescript.js' }),
      'node_modules/typescript/lib/typescript.js': code,
    });
    cleanups.push(() => project.cleanup());
    const facts = factsFor({ source: 'project', version: '6.0.2', dir: 'node_modules/typescript', case: 'project-6' });
    const resolver = resolverFor(project.dir, countingRunner(), {}, facts);
    return (await readOnce(resolver, 'ctx-1', facts)).failure;
  }

  for (const text of ['Fatal JavaScript out of memory: GC during deserialization', 'Fatal process out of memory: Zone']) {
    it(`V8's "${text}" is memory_budget, though the process ends with SIGTRAP`, async () => {
      const failure = await failureAfterTrap(text);
      assert.equal(failure?.degradedCode, 'memory_budget', String(failure?.message));
    });
  }

  it('a SIGTRAP with no out-of-memory text is resolver_failed: a failed V8 check ends that way too', async () => {
    const failure = await failureAfterTrap('Check failed: value->IsSmi().');
    assert.equal(failure?.degradedCode, 'resolver_failed', String(failure?.message));
  });

  it('no orphan after a kill: a worker killed from outside is gone, and so is the one a read replaces', async () => {
    const project = writeProject(FIXTURE);
    cleanups.push(() => project.cleanup());
    const runner = countingRunner();
    const resolver = resolverFor(project.dir, runner);
    const warm = await readOnce(resolver);
    assert.equal(warm.failure, undefined, String(warm.failure?.message));
    assert.equal(warm.edges.length, 1);
    const pid = resolver.info()?.pid;
    assert.ok(pid !== undefined);
    process.kill(pid, 'SIGKILL');
    await waitGone(pid);
    // The next read starts a fresh worker (a crash is not a latch), answers, and that worker is reaped on close.
    const next = await readOnce(resolver);
    assert.equal(next.failure, undefined, String(next.failure?.message));
    const second = resolver.info()?.pid;
    assert.ok(second !== undefined && second !== pid);
    await resolver.close();
    await waitGone(second);
    assert.equal(runner.workers.length, 2);
  });

  it('the production default always runs the sampler: the worker reports it, and a null limit is the only way to switch it off', async () => {
    const project = writeProject(FIXTURE);
    cleanups.push(() => project.cleanup());
    const resolver = resolverFor(project.dir, countingRunner());
    assert.equal((await readOnce(resolver)).failure, undefined);
    assert.equal(resolver.info()?.sampler, true);
    const bare = resolverFor(project.dir, countingRunner(), { rssLimitMb: null });
    assert.equal((await readOnce(bare)).failure, undefined);
    assert.equal(bare.info()?.sampler, false);
  });
});

describe('the memory-stop latch (TSM-05, T-03-272)', () => {
  it('latched until context changes: a stopped project answers memory_budget without starting a worker', async () => {
    const project = writeProject(FIXTURE);
    cleanups.push(() => project.cleanup());
    const runner = countingRunner();
    const resolver = resolverFor(project.dir, runner, { rssLimitMb: 60, sampleMs: 50 });
    assert.equal((await readOnce(resolver, 'ctx-1')).failure?.degradedCode, 'memory_budget');
    assert.equal(runner.workers.length, 1);

    // The same context: answered at once, nothing started.
    for (let i = 0; i < 3; i += 1) assert.equal((await readOnce(resolver, 'ctx-1')).failure?.degradedCode, 'memory_budget');
    assert.equal(runner.workers.length, 1, 'a project too large for the budget costs one failed start, not one per query');

    // A changed context (a config or compiler change) is a new question.
    assert.equal((await readOnce(resolver, 'ctx-2')).failure?.degradedCode, 'memory_budget');
    assert.equal(runner.workers.length, 2);
    assert.equal((await readOnce(resolver, 'ctx-2')).failure?.degradedCode, 'memory_budget');
    assert.equal(runner.workers.length, 2);

    // An explicit ask clears it.
    resolver.clearMemoryStop();
    assert.equal((await readOnce(resolver, 'ctx-2')).failure?.degradedCode, 'memory_budget');
    assert.equal(runner.workers.length, 3);

    // A new tier (a Host restart) has no memory of it.
    await resolver.close();
    const fresh = resolverFor(project.dir, runner, { rssLimitMb: 60, sampleMs: 50 });
    assert.equal((await readOnce(fresh, 'ctx-2')).failure?.degradedCode, 'memory_budget');
    assert.equal(runner.workers.length, 4);
  });

  it('a healthy worker is not restarted by a changed context: nothing latches because nothing stopped', async () => {
    const project = writeProject(FIXTURE);
    cleanups.push(() => project.cleanup());
    const runner = countingRunner();
    const resolver = resolverFor(project.dir, runner);
    assert.equal((await readOnce(resolver, 'ctx-1')).failure, undefined);
    assert.equal((await readOnce(resolver, 'ctx-2')).failure, undefined);
    assert.equal(runner.workers.length, 1, 'a changed context alone does not restart a healthy worker');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Through the Host: the read degrades, it does not fail.

interface World {
  ask(kind: string, args?: unknown): Promise<Envelope>;
  readonly runner: CountingRunner;
  readonly repoDir: string;
  write(rel: string, text: string): void;
  tier(): PreciseTier | undefined;
}

async function makeWorld(t: TestContext, precise: TypeScriptTierTuning): Promise<World> {
  const repo = await createTempGitRepo({ runner: createRealRunner({ decide: allowAll }), world: { committed: FIXTURE } });
  const tmp = makeTempDir();
  const engine = createGrammarEngine();
  const runner = countingRunner();
  let tier: PreciseTier | undefined;
  const host = createHost({
    roots: { repoRoot: repo.dir, userDir: path.join(tmp.path, 'user'), builtinDir: MODULES, npmRoots: [] },
    engine,
    runner,
    cwd: repo.dir,
    userDir: path.join(tmp.path, 'user'),
    cacheRoot: path.join(tmp.path, 'cache'),
    gitEnv: repo.envOverlay,
    eventSource: () => createManualEventSource().source,
    metrics: false,
    knownAdapters: ['typescript'],
    precise,
    tierHook: (built) => {
      tier = built;
    },
  });
  t.after(async () => {
    await host.close();
    await engine.dispose();
    tmp.cleanup();
    repo.cleanup();
  });
  const ask = (kind: string, args?: unknown): Promise<Envelope> => host.handle({ protocol: PROTOCOL_VERSION, kind, ...(args === undefined ? {} : { args }) });
  expectOk(await ask('build'));
  return { ask, runner, repoDir: repo.dir, write: (rel, text) => repo.write(rel, text), tier: () => tier };
}

function expectOk(envelope: Envelope): void {
  assert.equal(envelope.ok, true, JSON.stringify(envelope.diagnostics));
}

const rowsOf = (envelope: Envelope): Array<{ path: string; tier: string }> => (envelope.data as { results: Array<{ path: string; tier: string }> }).results;

describe('a read over a project that does not fit (TSM-05, D-21)', () => {
  it('memory_budget degrades the read to grammar edges and says why, once per context', async (t) => {
    const world = await makeWorld(t, { rssLimitMb: 60, sampleMs: 50 });
    const first = await world.ask('code_refs', { name: 'compute', path: 'src/lib.cts' });
    expectOk(first);
    assert.ok((first.degraded ?? []).includes('memory_budget'), JSON.stringify(first.degraded));
    assert.equal((first.degraded ?? []).includes('resolver_failed'), false);
    const inUser = rowsOf(first).filter((row) => row.path === 'src/user.cts');
    assert.ok(inUser.length > 0 && inUser.every((row) => row.tier === 'grammar'), 'the grammar edges are still there');
    assert.equal(world.runner.workers.length, 1);

    // Every later read in the same context is answered without a second start.
    const second = await world.ask('code_refs', { name: 'compute', path: 'src/lib.cts' });
    assert.ok((second.degraded ?? []).includes('memory_budget'));
    assert.equal(world.runner.workers.length, 1);

    // A config change (here a changed `include`) is a changed context: the project gets one more attempt.
    world.write('tsconfig.json', TSCONFIG.replace('"src"', '"src", "extra"'));
    // A config is not an indexed file, so a source edit moves the snapshot and the context is read afresh.
    world.write('src/lib.cts', `// edited\n${LIB}`);
    expectOk(await world.ask('maintain', { task: 'reconcile' }));
    const third = await world.ask('code_refs', { name: 'compute', path: 'src/lib.cts' });
    assert.ok((third.degraded ?? []).includes('memory_budget'));
    assert.equal(world.runner.workers.length, 2);
  });

  it('heap flag abort is memory_budget through the Host too', async (t) => {
    const world = await makeWorld(t, { heapMb: 16, rssLimitMb: null });
    const answer = await world.ask('code_refs', { name: 'compute', path: 'src/lib.cts' });
    expectOk(answer);
    assert.ok((answer.degraded ?? []).includes('memory_budget'), JSON.stringify(answer.degraded));
    assert.equal((answer.degraded ?? []).includes('resolver_failed'), false);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Task 2: the machine-wide pool, with a fake worker factory (no process).

interface FakeWorker extends PoolWorker {
  readonly tenant: string;
  alive: boolean;
}

const MB = 1024 * 1024;

function makePool(options: { readonly totalMb?: number; readonly workerMb?: number; readonly idleExitMs?: number } = {}) {
  const clock = new FakeClock(0);
  // 25 percent of the RAM is the budget: 4000 MB of RAM is a 1000 MB budget.
  const budget = createMemoryBudget({ totalMemBytes: (options.totalMb ?? 4000) * MB });
  const started: string[] = [];
  const stopped: string[] = [];
  let alive = 0;
  let mostAlive = 0;
  const pool = createWorkerPool<FakeWorker>({
    budget,
    clock,
    workerMb: options.workerMb ?? 400,
    ...(options.idleExitMs === undefined ? {} : { idleExitMs: options.idleExitMs }),
    start: async (tenant) => {
      started.push(tenant);
      alive += 1;
      mostAlive = Math.max(mostAlive, alive);
      const worker: FakeWorker = {
        tenant,
        alive: true,
        async stop() {
          if (!worker.alive) return;
          worker.alive = false;
          alive -= 1;
          stopped.push(tenant);
        },
      };
      return worker;
    },
  });
  return { pool, budget, clock, started, stopped, mostAlive: () => mostAlive };
}

const isMemoryBudget = (error: unknown): boolean => error instanceof ResolverFailure && error.degradedCode === 'memory_budget';

describe('the machine-wide worker pool (D-21, TSM-05)', () => {
  it('evicts least recently used idle worker: no more than two exist, and an evicted tenant restarts on demand', async () => {
    const { pool, started, stopped, mostAlive } = makePool();
    for (const tenant of ['A', 'B']) {
      await pool.acquire(tenant);
      pool.release(tenant);
    }
    await pool.acquire('C');
    pool.release('C');
    assert.deepStrictEqual(stopped, ['A'], 'A was used earliest');
    // A comes back: B is now the least recently used.
    const again = await pool.acquire('A');
    pool.release('A');
    assert.equal(again.alive, true);
    assert.deepStrictEqual(stopped, ['A', 'B']);
    assert.deepStrictEqual(started, ['A', 'B', 'C', 'A'], 'the eviction cost A one cold start');
    assert.equal(mostAlive(), 2);
    assert.deepStrictEqual(pool.status().workers.map((entry) => entry.tenant).sort(), ['A', 'C']);
  });

  it('a worker that is acquired again is the most recently used, even when it was started first', async () => {
    const { pool, stopped } = makePool();
    await pool.acquire('A');
    pool.release('A');
    await pool.acquire('B');
    pool.release('B');
    await pool.acquire('A');
    pool.release('A');
    await pool.acquire('C');
    pool.release('C');
    assert.deepStrictEqual(stopped, ['B']);
  });

  it('in-flight worker is not evicted: the newcomer is answered memory_budget and nothing is stopped', async () => {
    const { pool, started, stopped } = makePool();
    await pool.acquire('A');
    await pool.acquire('B');
    await assert.rejects(pool.acquire('C'), isMemoryBudget);
    assert.deepStrictEqual(stopped, []);
    assert.deepStrictEqual(started, ['A', 'B']);
    pool.release('B');
    await pool.acquire('C');
    assert.deepStrictEqual(stopped, ['B'], 'once B is idle it can go');
    assert.deepStrictEqual(pool.status().workers.map((entry) => entry.tenant).sort(), ['A', 'C']);
  });

  it('budget too small starts nothing: every tenant is answered memory_budget and no worker starts', async () => {
    const { pool, started } = makePool({ totalMb: 1024 });
    for (const tenant of ['A', 'B', 'C']) await assert.rejects(pool.acquire(tenant), isMemoryBudget);
    assert.deepStrictEqual(started, []);
    assert.equal(pool.status().usable, false);
  });

  it('a request larger than the whole budget is memory_budget even for an empty pool', async () => {
    const { pool, started } = makePool({ workerMb: 1001 });
    await assert.rejects(pool.acquire('A'), isMemoryBudget);
    assert.deepStrictEqual(started, []);
  });

  it('a failed start gives its reservation back and the error reaches the caller', async () => {
    const clock = new FakeClock(0);
    const budget = createMemoryBudget({ totalMemBytes: 4000 * MB });
    const pool = createWorkerPool<FakeWorker>({
      budget,
      clock,
      workerMb: 400,
      start: async () => {
        throw new Error('no start');
      },
    });
    await assert.rejects(pool.acquire('A'), /no start/);
    assert.equal(budget.status().reservedMb, 0);
  });

  it('idle release and restart: a worker idle for precise.idleExitMs is stopped, a request just before the deadline resets the timer', async () => {
    const { pool, clock, started, stopped, budget } = makePool({ idleExitMs: 300_000 });
    await pool.acquire('A');
    pool.release('A');
    await clock.advance(299_999);
    assert.deepStrictEqual(stopped, [], 'not yet');
    await pool.acquire('A');
    pool.release('A');
    await clock.advance(299_999);
    assert.deepStrictEqual(stopped, [], 'the request at the deadline started the wait again');
    assert.deepStrictEqual(started, ['A'], 'and it reused the worker');
    await clock.advance(1);
    await sleep(0);
    assert.deepStrictEqual(stopped, ['A']);
    assert.equal(budget.status().reservedMb, 0, 'its share of the budget is free again');
    assert.deepStrictEqual(pool.status().workers, []);
    await pool.acquire('A');
    assert.deepStrictEqual(started, ['A', 'A'], 'the next request restarts it');
  });

  it('a busy worker has no idle timer, and close stops everything and leaves no timer armed', async () => {
    const { pool, clock, stopped } = makePool({ idleExitMs: 1000 });
    await pool.acquire('A');
    await clock.advance(5000);
    await sleep(0);
    assert.deepStrictEqual(stopped, [], 'a request is in flight');
    pool.release('A');
    await pool.acquire('B');
    pool.release('B');
    assert.ok(clock.pending() > 0);
    await pool.close();
    assert.deepStrictEqual(stopped.sort(), ['A', 'B']);
    assert.equal(clock.pending(), 0, 'every timer was cancelled');
    await pool.close();
    await assert.rejects(pool.acquire('A'), isMemoryBudget);
  });

  it('a worker that ended by itself is dropped at release and does not hold the budget', async () => {
    const { pool, budget } = makePool();
    const worker = await pool.acquire('A');
    worker.alive = false;
    pool.release('A');
    assert.equal(budget.status().reservedMb, 0);
    assert.deepStrictEqual(pool.status().workers, []);
  });

  it('a request the running worker was not started for replaces it', async () => {
    const { pool, started, stopped } = makePool();
    const first = await pool.acquire('A', { matches: () => true });
    pool.release('A');
    const second = await pool.acquire('A', { matches: () => false });
    pool.release('A');
    assert.notEqual(first, second);
    assert.deepStrictEqual(stopped, ['A']);
    assert.deepStrictEqual(started, ['A', 'A']);
    assert.equal(pool.status().reservedMb, 400, 'one reservation for the one worker');
  });

  it('the memory-stop latch is per tenant and per context key', async () => {
    const { pool } = makePool();
    assert.equal(pool.memoryStopped('A', 'k1'), false);
    pool.markMemoryStop('A', 'k1');
    assert.equal(pool.memoryStopped('A', 'k1'), true);
    assert.equal(pool.memoryStopped('B', 'k1'), false, 'another tenant is not affected');
    assert.equal(pool.memoryStopped('A', 'k2'), false, 'a changed context is a new question');
    assert.equal(pool.memoryStopped('A', 'k1'), false, 'and it cleared the latch');
    pool.markMemoryStop('A', 'k1');
    pool.markMemoryStop('B', 'k1');
    pool.clearMemoryStop('A');
    assert.equal(pool.memoryStopped('A', 'k1'), false);
    assert.equal(pool.memoryStopped('B', 'k1'), true);
    pool.clearMemoryStop();
    assert.equal(pool.memoryStopped('B', 'k1'), false);
  });

  it('drop ends a tenant: its worker is stopped, its share freed and its latch forgotten', async () => {
    const { pool, stopped, budget } = makePool();
    await pool.acquire('A');
    pool.release('A');
    pool.markMemoryStop('A', 'k');
    await pool.drop('A');
    assert.deepStrictEqual(stopped, ['A']);
    assert.equal(budget.status().reservedMb, 0);
    assert.equal(pool.memoryStopped('A', 'k'), false);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Task 2: real workers on the pool.

const MULTI = ['a', 'b', 'c'] as const;
const MULTI_FILES: Readonly<Record<string, string>> = Object.fromEntries(
  MULTI.flatMap((dir) => [
    [`${dir}/tsconfig.json`, TSCONFIG],
    [`${dir}/src/lib.cts`, LIB],
    [`${dir}/src/user.cts`, USER],
  ]),
);
const MULTI_FACTS: PreciseFacts = {
  ownerOf: (p) => (MULTI.some((dir) => p.startsWith(`${dir}/`)) ? `${p.split('/')[0] ?? ''}/tsconfig.json` : undefined),
  requiresOwner: (p) => /\.(?:[cm]?ts|tsx)$/.test(p),
  compiler: { source: 'bundled', version: '6.0.3', reason: 'no project compiler', case: 'none' },
  configs: MULTI.map((dir) => `${dir}/tsconfig.json`),
};
const multiSite = (dir: string): RefSiteKey => ({ path: `${dir}/src/user.cts`, span: span(3, 9, 3, 16), name: 'compute' });

async function readDir(resolver: TypeScriptResolver, dir: string): Promise<number> {
  const edges: unknown[] = [];
  for await (const item of resolver.resolveScoped(MULTI_FACTS, NO_OVERLAY, contextOf('multi'), [multiSite(dir)], everything)) {
    if (!('kind' in item && item.kind === 'notice')) edges.push(item);
  }
  return edges.length;
}

describe('programs inside one worker (Pitfall 8, plan 03-27)', () => {
  it('programs dropped least recently used: past 70 percent of the limit the oldest go, the one in use stays, every answer is right', async () => {
    const project = writeProject(MULTI_FILES);
    cleanups.push(() => project.cleanup());
    // The sampler is switched off by its period (an hour) so that only the program rule is under test.
    const quiet = { sampleMs: 3_600_000 };

    // Calibrate on this machine: the worker's RSS after one, two and three programs, with a limit nothing reaches.
    const calibrate = resolverFor(project.dir, countingRunner(), { ...quiet, rssLimitMb: 16_384 }, MULTI_FACTS);
    const rss: number[] = [];
    for (const dir of MULTI) {
      assert.equal(await readDir(calibrate, dir), 1);
      rss.push(calibrate.info()?.lastRssMb ?? 0);
    }
    assert.equal(calibrate.info()?.programs, 3, 'with room, every program stays');
    await calibrate.close();
    const [, two, three] = rss;
    assert.ok(two !== undefined && three !== undefined && three > two, JSON.stringify(rss));
    // Two programs are under 70 percent of the limit, the third is over it.
    const limitMb = Math.ceil((two + three) / 2 / PROGRAM_EVICT_FRACTION);

    const bounded = resolverFor(project.dir, countingRunner(), { ...quiet, rssLimitMb: limitMb }, MULTI_FACTS);
    const seen: number[] = [];
    for (const dir of ['a', 'b', 'c', 'a']) {
      assert.equal(await readDir(bounded, dir), 1, `config ${dir} answered`);
      seen.push(bounded.info()?.programs ?? -1);
    }
    const detail = JSON.stringify({ seen, rss, limitMb });
    assert.ok(seen.every((count) => count >= 1 && count <= 2), detail);
    assert.ok(seen.some((count, index) => index > 0 && count <= (seen[index - 1] ?? 0)), `a program was dropped: ${detail}`);
  });

  it('a worker started without a limit never drops a program', async () => {
    const project = writeProject(MULTI_FILES);
    cleanups.push(() => project.cleanup());
    const resolver = resolverFor(project.dir, countingRunner(), { rssLimitMb: null }, MULTI_FACTS);
    for (const dir of MULTI) assert.equal(await readDir(resolver, dir), 1);
    assert.equal(resolver.info()?.programs, 3);
  });
});

describe('many tenants on one Host memory (TSM-05, D-21)', () => {
  it('one pool per host: two tenants share the budget, the second evicts the first, and the first restarts cold with right answers', async () => {
    const one = writeProject(FIXTURE);
    const two = writeProject(FIXTURE);
    cleanups.push(() => one.cleanup(), () => two.cleanup());
    // 4 GiB of RAM: a 1024 MB budget, and a worker is given the whole of it, so only one worker lives at a time.
    const memory = createResolverMemory({ totalMemBytes: 4 * 1024 * MB });
    cleanups.push(() => memory.pool.close());
    const runner = countingRunner();
    const first = resolverFor(one.dir, runner, { memory });
    const second = resolverFor(two.dir, runner, { memory });

    assert.equal((await readOnce(first)).edges.length, 1);
    const firstPid = first.info()?.pid;
    assert.ok(firstPid !== undefined);
    assert.equal((await readOnce(second)).edges.length, 1);
    await waitGone(firstPid);
    assert.equal(first.info(), undefined, 'the first tenant has no worker now');
    assert.equal(memory.pool.status().workers.length, 1);

    const again = await readOnce(first);
    assert.equal(again.failure, undefined);
    assert.equal(again.edges.length, 1, 'the cold start cost time, not correctness');
    assert.equal(runner.workers.length, 3);
    assert.equal(memory.pool.status().workers.length, 1);
    assert.equal(memory.pool.status().reservedMb <= memory.budget.derived.budgetMb, true);

    // Closing one tenant frees its share without touching the shared pool.
    await first.close();
    assert.deepStrictEqual(memory.pool.status().workers, []);
    assert.equal((await readOnce(second)).edges.length, 1, 'the other tenant is unaffected');
  });

  it('budget too small starts nothing: a machine below the floor answers memory_budget and never spawns a worker', async () => {
    const project = writeProject(FIXTURE);
    cleanups.push(() => project.cleanup());
    const runner = countingRunner();
    const resolver = resolverFor(project.dir, runner, { totalMemBytes: 1024 * MB });
    const { failure, edges } = await readOnce(resolver);
    assert.equal(edges.length, 0);
    assert.equal(failure?.degradedCode, 'memory_budget');
    assert.equal(runner.workers.length, 0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The native program of TypeScript 7 (plan 06-25).

const SEVEN: PreciseFacts['compiler'] = { source: 'project', version: '7.1.2', dir: 'node_modules/typescript', case: 'project-7-sync' };

/** `files` files of `perFile` interfaces each: what makes the native program's memory large. */
function manyDeclarations(files: number, perFile: number): Record<string, string> {
  return Object.fromEntries(
    Array.from({ length: files }, (_, file) => [
      `src/many${String(file)}.cts`,
      Array.from({ length: perFile }, (_, at) => `export interface T${String(file)}_${String(at)} { a: string; b: number; c(x: T${String(file)}_${String(at)}): void; d: { e: boolean[] } }`).join('\n'),
    ]),
  );
}

/** A repository with the installed TypeScript 7.1 and its native program. */
function writeSeven(extra: Readonly<Record<string, string>> = {}): string {
  const project = writeProject({ ...FIXTURE, ...extra });
  cleanups.push(() => project.cleanup());
  installTypeScript7Program(project.dir);
  installTypeScript7(project.dir);
  return project.dir;
}

/** A program that needs far more memory than the worker: about three times the worker's own on the systems tried. */
const LARGE = manyDeclarations(300, 300);
/** Above what the worker alone holds, below what worker and native program hold together over {@link LARGE}. */
const BETWEEN_MB = 250;

interface Listing {
  readonly runner: CommandRunner;
  /** The answer of each process list the client read, in order. */
  readonly lists: string[];
  /** The most lists that were being read at one time. */
  mostAtOnce(): number;
}

/**
 * The real runner, with a record of every process list. With `script` the list is not read from the system: the script
 * says what it shows, after `delayMs`, and the permission rule still judges the spec by the real shape.
 */
function listing(script?: () => string, delayMs = 0): Listing {
  const real = createRealRunner({ builtinShapes: productionShapes() });
  const scripted = createRecordingRunner({ builtinShapes: [processListShape()], respond: () => ({ stdout: script?.() ?? '' }) });
  const lists: string[] = [];
  let running = 0;
  let most = 0;
  return {
    lists,
    mostAtOnce: () => most,
    runner: {
      run: async (spec, ctx) => {
        if (spec.builtinId !== PROCESS_LIST_ID) return real.run(spec, ctx);
        running += 1;
        most = Math.max(most, running);
        if (delayMs > 0) await sleep(delayMs);
        const result = await (script === undefined ? real : scripted).run(spec, ctx);
        running -= 1;
        lists.push(Buffer.from(result.stdout).toString('utf8'));
        return result;
      },
      stream: (spec, ctx) => real.stream(spec, ctx),
    },
  };
}

/** The `[pid, ppid, rss in KB]` rows of a list. */
const rowsIn = (list: string): number[][] => list.split('\n').map((line) => line.trim().split(/\s+/).map(Number));

/** The processes `parent` started, read by the test itself: only the rows of a worker it started are looked at. */
async function childrenOf(parent: number): Promise<number[]> {
  if (process.platform === 'linux') {
    return fs.readdirSync('/proc').filter((name) => /^[0-9]+$/.test(name)).flatMap((name) => {
      try {
        return new RegExp(`^PPid:\\s*${String(parent)}$`, 'm').test(fs.readFileSync(`/proc/${name}/status`, 'utf8')) ? [Number(name)] : [];
      } catch {
        return [];
      }
    });
  }
  const result = await createRealRunner({ builtinShapes: [processListShape()] }).run({ executable: '/bin/ps', args: ['-A', '-o', 'pid=,ppid=,rss='], builtinId: PROCESS_LIST_ID });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  return rowsIn(Buffer.from(result.stdout).toString('utf8')).flatMap(([pid, ppid]) => (ppid === parent && pid !== undefined ? [pid] : []));
}

/** The process ids of the workers that said `ready`, in order. */
function readyPids(events: readonly WireEvent[]): number[] {
  return events.flatMap((event) => (event.dir === 'in' && event.message.t === 'ready' && event.message.pid !== undefined ? [event.message.pid] : []));
}

const NO_PROCESS_TOOLS = { skip: process.platform === 'win32' };

describe('the memory of the native program of TypeScript 7 (plan 06-25)', () => {
  it('the native program counts against the budget', NO_PROCESS_TOOLS, async () => {
    const dir = writeSeven(LARGE);
    const facts = factsFor(SEVEN);

    const seen = listing();
    const events: WireEvent[] = [];
    const resolver = resolverFor(dir, seen.runner, { rssLimitMb: BETWEEN_MB, onWire: (event) => events.push(event) }, facts);
    const { failure, edges } = await readOnce(resolver, 'ctx-1', facts);
    assert.equal(failure?.degradedCode, 'memory_budget', String(failure?.message));
    assert.equal(edges.length, 0);
    assert.equal(resolver.info(), undefined);

    const [worker] = readyPids(events);
    assert.ok(worker !== undefined);
    await waitGone(worker);
    if (process.platform === 'darwin') {
      const natives = rowsIn(seen.lists.at(-1) ?? '').flatMap(([pid, ppid]) => (ppid === worker && pid !== undefined ? [pid] : []));
      assert.equal(natives.length, 1, 'the list that stopped the worker showed its native program');
      for (const pid of natives) await waitGone(pid);
    }

    // The stop is latched as every memory stop is: the same context starts no second worker.
    assert.equal((await readOnce(resolver, 'ctx-1', facts)).failure?.degradedCode, 'memory_budget');
    assert.equal(readyPids(events).length, 1);

    // The control: without the sum the same limit holds, so the worker alone does not reach it.
    const alone = resolverFor(dir, countingRunner(), { rssLimitMb: BETWEEN_MB, platform: 'win32' }, facts);
    const control = await readOnce(alone, 'ctx-1', facts);
    assert.equal(control.failure, undefined, String(control.failure?.message));
    assert.equal(control.edges.length, 1);
    assert.equal(alone.info()?.nativeMemory, 'not_measured');
    await alone.close();
  });

  it('the watch ends the worker while the question runs, not only when it ends', NO_PROCESS_TOOLS, async () => {
    const dir = writeSeven(LARGE);
    const facts = factsFor(SEVEN);
    const events: WireEvent[] = [];
    let natives: number[] = [];
    const seen = listing(() => {
      const [worker] = readyPids(events);
      return `${String(worker)} 1 ${String(100 * 1024)}\n999999999 ${String(worker)} ${String(10_000 * 1024)}\n`;
    });
    const runner: CommandRunner = {
      // The test takes the native program's id before the watch learns that the sum is over the limit.
      run: async (spec, ctx) => {
        const [worker] = readyPids(events);
        if (spec.builtinId === PROCESS_LIST_ID && natives.length === 0 && worker !== undefined) natives = await childrenOf(worker);
        return seen.runner.run(spec, ctx);
      },
      stream: (spec, ctx) => seen.runner.stream(spec, ctx),
    };
    const resolver = resolverFor(dir, runner, { rssLimitMb: 4000, platform: 'darwin', nativeSampleMs: 5, onWire: (event) => events.push(event) }, facts);
    const { failure } = await readOnce(resolver, 'ctx-1', facts);
    assert.equal(failure?.degradedCode, 'memory_budget', String(failure?.message));
    const asked = events.find((event) => event.dir === 'out' && event.message.t === 'resolve');
    assert.ok(asked !== undefined);
    assert.equal(events.some((event) => event.dir === 'in' && event.message.t === 'done'), false, 'the question had not ended');
    const [worker] = readyPids(events);
    assert.ok(worker !== undefined);
    await waitGone(worker);
    assert.equal(natives.length, 1);
    for (const pid of natives) await waitGone(pid);
  });

  it('one process list is read at a time', async () => {
    const dir = writeSeven(manyDeclarations(100, 200));
    const facts = factsFor(SEVEN);
    const events: WireEvent[] = [];
    // Each list takes far longer than the watch's period.
    const seen = listing(() => `${String(readyPids(events)[0])} 1 1024\n`, 60);
    const resolver = resolverFor(dir, seen.runner, { platform: 'darwin', nativeSampleMs: 1, onWire: (event) => events.push(event) }, facts);
    assert.equal((await readOnce(resolver, 'ctx-1', facts)).failure, undefined);
    assert.ok(seen.lists.length >= 2, `${String(seen.lists.length)} lists`);
    assert.equal(seen.mostAtOnce(), 1);
  });

  it('info reports the sum of the worker and its native program', async () => {
    const dir = writeSeven();
    const facts = factsFor(SEVEN);
    const events: WireEvent[] = [];
    const seen = listing(() => {
      const worker = String(readyPids(events)[0]);
      return [`${worker} 1 ${String(1000 * 1024)}`, `999999998 ${worker} ${String(1500 * 1024)}`, `999999999 999999998 ${String(500 * 1024)}`, `7 1 ${String(9000 * 1024)}`, ''].join('\n');
    });
    const resolver = resolverFor(dir, seen.runner, { rssLimitMb: 4000, platform: 'darwin', onWire: (event) => events.push(event) }, facts);
    assert.equal((await readOnce(resolver, 'ctx-1', facts)).failure, undefined);
    const info = resolver.info();
    assert.equal(info?.nativeMemory, 'measured');
    assert.equal(info?.lastRssMb, 3000);
    assert.equal(info?.peakRssMb, 3000);
    assert.equal(seen.lists.length, 1, 'a question shorter than the period is measured once, when it ends');
  });

  it('the running system measures the native program', NO_PROCESS_TOOLS, async () => {
    const dir = writeSeven(manyDeclarations(100, 200));
    const facts = factsFor(SEVEN);
    const resolver = resolverFor(dir, countingRunner(), {}, facts);
    assert.equal((await readOnce(resolver, 'ctx-1', facts)).failure, undefined);
    const info = resolver.info();
    assert.equal(info?.nativeMemory, 'measured');
    assert.ok(info.lastRssMb > info.rssMb, `${String(info.lastRssMb)} MB with the program, ${String(info.rssMb)} MB for the worker when it was ready`);
    assert.ok(info.peakRssMb >= info.lastRssMb);
  });

  it('where the memory cannot be read the answer still comes, and info says not measured', async () => {
    const dir = writeSeven();
    const facts = factsFor(SEVEN);
    const refused = createRealRunner({ builtinShapes: [compilerWorkerShape({ execPath: process.execPath, workerPath: WORKER })] });
    for (const [name, resolver] of [
      ['a refused list', resolverFor(dir, refused, { platform: 'darwin' }, facts)],
      ['Windows', resolverFor(dir, countingRunner(), { platform: 'win32' }, facts)],
    ] as const) {
      const { edges, failure } = await readOnce(resolver, 'ctx-1', facts);
      assert.equal(failure, undefined, name);
      assert.equal(edges.length, 1, name);
      assert.equal(resolver.info()?.nativeMemory, 'not_measured', name);
      assert.equal(resolver.info()?.sampler, true, `${name}: the worker's own watch still runs`);
    }
  });

  it('a worker of the 6.x side starts no process list', async () => {
    const project = writeProject(FIXTURE);
    cleanups.push(() => project.cleanup());
    const seen = listing(() => '');
    const resolver = resolverFor(project.dir, seen.runner, { platform: 'darwin', nativeSampleMs: 1 });
    assert.equal((await readOnce(resolver)).edges.length, 1);
    assert.equal(seen.lists.length, 0);
    assert.equal(resolver.info()?.nativeMemory, 'none');
  });

  it('no native program is left after a kill', NO_PROCESS_TOOLS, async () => {
    const dir = writeSeven();
    const facts = factsFor(SEVEN);
    const resolver = resolverFor(dir, countingRunner(), {}, facts);
    assert.equal((await readOnce(resolver, 'ctx-1', facts)).failure, undefined);
    const worker = resolver.info()?.pid;
    assert.ok(worker !== undefined);
    const natives = await childrenOf(worker);
    assert.equal(natives.length, 1);
    process.kill(worker, 'SIGKILL');
    await waitGone(worker);
    for (const pid of natives) await waitGone(pid);
  });

  it('a released worktree and a closed tier leave no native program', NO_PROCESS_TOOLS, async () => {
    const dir = writeSeven();
    const facts = factsFor(SEVEN);
    const tier = createTypeScriptTier({ runner: countingRunner() });
    cleanups.push(() => tier.close());
    const ask = async (): Promise<number[]> => {
      const scope = { worktree: dir, project: { precise: facts }, overlay: NO_OVERLAY } as unknown as Parameters<PreciseTier['resolver']>[3];
      for await (const item of tier.resolver([SITE], contextOf('ctx-1'), everything, scope)) assert.ok(item);
      const [info] = tier.info();
      assert.ok(info?.pid !== undefined);
      const natives = await childrenOf(info.pid);
      assert.equal(natives.length, 1);
      return [info.pid, ...natives];
    };
    const released = await ask();
    assert.ok(tier.release !== undefined);
    await tier.release(dir);
    for (const pid of released) await waitGone(pid);
    const closed = await ask();
    await tier.close();
    for (const pid of closed) await waitGone(pid);
  });
});
