/**
 * The trial of two TypeScript compilers on one repository (plan 06-26, D-25), run by hand:
 *
 *     node scripts/typescript-trial.ts [--repo <address>] [--commit <id>] [--runs <n>] [--every-file] [--no-install]
 *                                      [--no-registry] [--keep] [--out <folder>]
 *
 * It clones the repository at the commit into a new folder below the system's temporary folder, with hooks off, indexes
 * its code files as Atlas does and asks every reference site and the relations of every file through one side, then the
 * other, in turn: TypeScript 6.0.3 as Atlas ships it, and the installed TypeScript 7 as the clone's own compiler with
 * its native program. Both sides run the product's resolver and compiler worker with the product's limits. It prints a
 * report in Markdown; `--out` also writes the report, the failures and every place the sides differ there. It removes
 * the folder it made unless `--keep` is given.
 *
 * Atlas asks a compiler only about files a config includes. `--every-file` also asks the others, through one config the
 * trial writes into the clone, which both sides read.
 *
 * Nothing of the clone is run: its dependencies are installed with `npm ci --ignore-scripts` (or left out), and both
 * compilers come from this checkout. No dependency or version of this package changes.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { satisfies } from 'semver';

import { allowAll, compilerWorkerShape, createRealRunner, processListShape } from '../src/command-runner/index.ts';
import type { CommandRunner } from '../src/command-runner/index.ts';
import { ResolverFailure, isResolverNotice, symbolKey } from '../src/facts/index.ts';
import type { CompilerFacts, LocatedSymbol, OverlaySnapshot, PreciseFacts, RefSiteKey, ResolutionContext, SymbolLookup } from '../src/facts/index.ts';
import { createGrammarEngine } from '../src/grammar-engine/index.ts';
import { DEFAULT_INDEXER_CONFIG, createModuleHost } from '../src/indexer/index.ts';
import { createNativeMemory } from '../src/precise-resolver/typescript/native-memory.ts';
import { PRECISE_DEFAULTS, PRECISE_LIMITS, budgetFor, bundledCompilerDir, createTypeScriptResolver, resolveWorkerPath } from '../src/precise-resolver/typescript/index.ts';
import type { TypeScriptResolver, WireEvent } from '../src/precise-resolver/typescript/index.ts';
import { createSourceTree } from '../src/source-tree/index.ts';
import { createTenantProjectProvider } from '../src/tenant/project.ts';
import { cloneAddress } from './gsd-core-flow.ts';

export const DEFAULT_REPO = 'https://github.com/open-gsd/gsd-core';
/** The commit of the phase's research. */
export const DEFAULT_COMMIT = 'a6553810a5df934d7bf37b6e3c09c73bae7c2f76';
const USAGE =
  'usage: node scripts/typescript-trial.ts [--repo <address>] [--commit <id>] [--runs <n>] [--every-file] [--no-install] [--no-registry] [--keep] [--out <folder>]';

const ROOT = path.resolve(import.meta.dirname, '..');
/** How many examples of each sort the comparison names. */
export const EXAMPLES = 20;
/** Files in one relations request: the client caps the bytes of one answer at one protocol line. */
const FILES_PER_REQUEST = 200;
/** How often the trial itself reads the memory of a worker and everything below it. */
const SAMPLE_MS = 200;
/** A clone and an install take longer than the runner allows a command. */
const LONG_TIMEOUT_MS = 900_000;
/** Where the copied compilers go in the clone: a dot folder, which no `include` of a config reaches. */
const PLACE = '.atlas-trial';

// ---------------------------------------------------------------------------
// The comparison
// ---------------------------------------------------------------------------

/** What one side answered at one place: a reference site, or the declaring end of a relation. */
export interface Answer {
  /** Repo-relative POSIX path. */
  readonly path: string;
  /** One-based. */
  readonly line: number;
  /** Zero-based, in UTF-16 code units. */
  readonly column: number;
  readonly name: string;
  readonly targets: readonly string[];
}

export interface Example {
  readonly path: string;
  readonly line: number;
  readonly name: string;
  readonly first: readonly string[];
  readonly second: readonly string[];
}

export interface Sorted {
  readonly count: number;
  readonly examples: readonly Example[];
}

export interface Comparison {
  readonly equal: Sorted;
  readonly onlyFirst: Sorted;
  readonly onlySecond: Sorted;
  readonly different: Sorted;
}

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const keyOf = (answer: Pick<Answer, 'path' | 'line' | 'column' | 'name'>): string =>
  `${answer.path}\u0000${String(answer.line)}\u0000${String(answer.column)}\u0000${answer.name}`;

/** One entry for each place, its targets as a sorted set. */
function byPlace(answers: Iterable<Answer>): Map<string, Answer> {
  const out = new Map<string, Answer>();
  for (const answer of answers) {
    const key = keyOf(answer);
    const targets = new Set([...(out.get(key)?.targets ?? []), ...answer.targets]);
    out.set(key, { ...answer, targets: [...targets].sort(compareText) });
  }
  return out;
}

const sameTargets = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((target, at) => target === b[at]);

/**
 * The places of both lists sorted into equal, only in the first, only in the second and different (the same place, other
 * targets). The order of the targets does not count. Each sort names up to `examples` places, by path and line.
 */
export function compareAnswers(first: Iterable<Answer>, second: Iterable<Answer>, examples: number = EXAMPLES): Comparison {
  const left = byPlace(first);
  const right = byPlace(second);
  const places = [...new Map([...left, ...right]).values()].sort(
    (a, b) => compareText(a.path, b.path) || a.line - b.line || a.column - b.column || compareText(a.name, b.name),
  );
  const sorted = {
    equal: { count: 0, examples: [] as Example[] },
    onlyFirst: { count: 0, examples: [] as Example[] },
    onlySecond: { count: 0, examples: [] as Example[] },
    different: { count: 0, examples: [] as Example[] },
  };
  for (const place of places) {
    const one = left.get(keyOf(place))?.targets;
    const other = right.get(keyOf(place))?.targets;
    const sort = one === undefined ? sorted.onlySecond : other === undefined ? sorted.onlyFirst : sameTargets(one, other) ? sorted.equal : sorted.different;
    sort.count += 1;
    if (sort.examples.length < examples) sort.examples.push({ path: place.path, line: place.line, name: place.name, first: one ?? [], second: other ?? [] });
  }
  return sorted;
}

interface End {
  readonly path: string;
  readonly row: number;
  readonly col: number;
  readonly name: string;
}

/** One relation as the worker reports it: both ends by the name token of the declaration (zero-based row). */
export interface RelationMessage {
  readonly relation: string;
  readonly from: End;
  readonly to: End;
}

const endText = (end: End): string => `${end.path}:${String(end.row + 1)}:${String(end.col)} ${end.name}`;

/** Relations as answers, so that they are compared as the sites are: the declaring end and the kind name the place. */
export function relationAnswers(messages: Iterable<RelationMessage>): Answer[] {
  return [
    ...byPlace(
      (function* () {
        for (const { relation, from, to } of messages) {
          yield { path: from.path, line: from.row + 1, column: from.col, name: `${relation} from ${from.name}`, targets: [endText(to)] };
        }
      })(),
    ).values(),
  ];
}

// ---------------------------------------------------------------------------
// The clone and the index
// ---------------------------------------------------------------------------

export interface TrialCompiler {
  /** What the report calls the side. */
  readonly id: string;
  /** The version the worker must report; another one means the side did not answer. */
  readonly version: string;
  /** The compiler package that is copied into the clone as its own compiler, or null for the one Atlas ships. */
  readonly packageDir: string | null;
  /** The package with its native program, copied beside it. */
  readonly programDir?: string;
  /** A memory limit for this side's worker, in megabytes; absent for the limit Atlas derives from the machine. */
  readonly rssLimitMb?: number;
}

export interface TrialOptions {
  readonly repo: string;
  readonly commit: string;
  readonly runs?: number;
  /** Install the clone's dependencies with `npm ci --ignore-scripts`. */
  readonly install?: boolean;
  /** Ask the npm registry for the installed size of each platform package. */
  readonly registry?: boolean;
  /** Keep the folder the trial made. */
  readonly keep?: boolean;
  /** Also ask the code files no config includes, through one config the trial writes into the clone. */
  readonly everyFile?: boolean;
  readonly compilers?: readonly [TrialCompiler, TrialCompiler];
  readonly log?: (line: string) => void;
}

const nodeRequire = createRequire(import.meta.url);
const folderOf = (name: string, from: NodeJS.Require = nodeRequire): string => path.dirname(from.resolve(`${name}/package.json`));

interface Manifest {
  readonly name: string;
  readonly version: string;
  readonly optionalDependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
  readonly peerDependenciesMeta?: Readonly<Record<string, { readonly optional?: boolean }>>;
}

const manifestOf = (dir: string): Manifest => JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as Manifest;

/** The two sides of the trial as installed here. */
function installedCompilers(): readonly [TrialCompiler, TrialCompiler] {
  const six = manifestOf(bundledCompilerDir()).version;
  const sevenDir = folderOf('typescript-7');
  const seven = manifestOf(sevenDir).version;
  const programDir = folderOf(`@typescript/typescript-${process.platform}-${process.arch}`, createRequire(path.join(sevenDir, 'package.json')));
  return [
    { id: six, version: six, packageDir: null },
    { id: seven, version: seven, packageDir: sevenDir, programDir },
  ];
}

interface Clone {
  readonly base: string;
  readonly dir: string;
  readonly runner: CommandRunner;
  /** A home of its own and git configuration of its own: nothing of the person's machine is used. */
  readonly env: Readonly<Record<string, string>>;
  git(args: readonly string[]): Promise<string>;
}

async function cloneAt(base: string, repo: string, commit: string): Promise<Clone> {
  const runner = createRealRunner({ decide: allowAll });
  const home = path.join(base, 'home');
  fs.mkdirSync(home);
  const config = path.join(base, 'gitconfig');
  fs.writeFileSync(config, '');
  const dir = path.join(base, 'clone');
  const env: Readonly<Record<string, string>> = {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: home,
    XDG_CACHE_HOME: path.join(home, '.cache'),
    GIT_CONFIG_GLOBAL: config,
    GIT_CONFIG_SYSTEM: config,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_ALLOW_PROTOCOL: 'http:https:ssh:git:file',
  };
  const off = ['-c', `core.hooksPath=${os.devNull}`, '-c', 'core.fsmonitor=false', '-c', 'core.symlinks=false', '-c', 'core.autocrlf=false'];
  const run = async (cwd: string, args: readonly string[]): Promise<string> => {
    const result = await runner.run({ executable: 'git', args: [...off, ...args], cwd, env, timeoutMs: LONG_TIMEOUT_MS, maxStdoutBytes: 64 * 1_048_576 });
    if (!result.ok) throw new Error(`git ${args[0] ?? ''} failed: ${Buffer.from(result.stderr).toString('utf8').trim()}`);
    return Buffer.from(result.stdout).toString('utf8');
  };
  await run(base, ['clone', '--quiet', '--no-checkout', '--no-hardlinks', '--', cloneAddress(repo), dir]);
  const git = (args: readonly string[]): Promise<string> => run(dir, args);
  await git(['checkout', '--quiet', '--detach', commit]);
  const head = (await git(['rev-parse', 'HEAD'])).trim();
  if (head !== commit) throw new Error(`the clone is at ${head}, not at ${commit}`);
  return { base, dir, runner, env, git };
}

const REGISTRY = 'https://registry.npmjs.org/';

async function npm(clone: Clone, cwd: string, args: readonly string[]): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  const userconfig = path.join(clone.base, 'npmrc');
  if (!fs.existsSync(userconfig)) fs.writeFileSync(userconfig, '');
  const result = await clone.runner.run({
    executable: 'npm',
    args: [...args, `--registry=${REGISTRY}`],
    cwd,
    env: { ...clone.env, npm_config_userconfig: userconfig, npm_config_cache: path.join(clone.base, 'npm-cache') },
    timeoutMs: LONG_TIMEOUT_MS,
    maxStdoutBytes: 16 * 1_048_576,
  });
  return { ok: result.ok, stdout: Buffer.from(result.stdout).toString('utf8'), stderr: Buffer.from(result.stderr).toString('utf8') };
}

/** Installs the clone's dependencies without running any script, and says what was done. */
async function installDependencies(clone: Clone): Promise<string> {
  const lock = path.join(clone.dir, 'package-lock.json');
  if (!fs.existsSync(lock)) return 'left out (the repository has no package-lock.json)';
  const packages = Object.values((JSON.parse(fs.readFileSync(lock, 'utf8')) as { packages?: Record<string, { resolved?: string; link?: boolean }> }).packages ?? {});
  const elsewhere = packages.filter((each) => each.resolved !== undefined && each.link !== true && !each.resolved.startsWith(REGISTRY));
  if (elsewhere.length > 0) return `left out (${String(elsewhere.length)} locked packages do not come from the public registry)`;
  const done = await npm(clone, clone.dir, ['ci', '--ignore-scripts', '--no-audit', '--no-fund']);
  if (!done.ok) return `left out (npm ci failed: ${done.stderr.trim().split('\n').slice(0, 2).join(' ').slice(0, 200)})`;
  return 'installed with `npm ci --ignore-scripts`';
}

const copy = (from: string, to: string): void => {
  fs.cpSync(from, to, { recursive: true, dereference: true, mode: fs.constants.COPYFILE_FICLONE });
};

/** Copies a side's compiler into the clone and says what the worker is told about it. */
function place(clone: Clone, compiler: TrialCompiler, at: number): CompilerFacts {
  if (compiler.packageDir === null) return { source: 'bundled', version: compiler.version, case: 'none' };
  const dir = `${PLACE}/${String(at)}/typescript`;
  copy(compiler.packageDir, path.join(clone.dir, ...dir.split('/')));
  if (compiler.programDir !== undefined) {
    const { name } = manifestOf(compiler.programDir);
    copy(compiler.programDir, path.join(clone.dir, PLACE, String(at), 'node_modules', ...name.split('/')));
  }
  return { source: 'project', version: compiler.version, dir, case: 'project-7-sync' };
}

interface Indexed {
  readonly files: number;
  readonly outputs: number;
  readonly symbolCount: number;
  readonly siteCount: number;
  /** The sites a config owns, in the batches the whole pass asks. */
  readonly batches: ReadonlyArray<readonly RefSiteKey[]>;
  readonly fileBatches: ReadonlyArray<readonly string[]>;
  /** The file the one-line edit is made in, and its sites. */
  readonly edit: { readonly path: string; readonly sites: readonly RefSiteKey[] };
  readonly overlay: OverlaySnapshot;
  readonly context: ResolutionContext;
  readonly facts: PreciseFacts;
  readonly symbols: SymbolLookup;
  /** The files asked through the config the trial wrote, which no config of the repository includes. */
  readonly added: number;
}

/**
 * Writes one config that includes `files` and nothing else, with the settings of the repository's first config, and
 * gives the facts that name it for them.
 */
function withEveryFile(clone: Clone, facts: PreciseFacts, files: readonly string[]): PreciseFacts {
  const config = `${PLACE}/every-file.json`;
  const [base] = facts.configs;
  fs.mkdirSync(path.join(clone.dir, PLACE), { recursive: true });
  fs.writeFileSync(
    path.join(clone.dir, ...config.split('/')),
    JSON.stringify({
      ...(base === undefined ? {} : { extends: `../${base}` }),
      compilerOptions: { allowJs: true, noEmit: true, rootDir: '..' },
      include: [],
      files: files.map((file) => `../${file}`),
    }),
  );
  const added = new Set(files);
  return { ...facts, configs: [...facts.configs, config], ownerOf: (file) => (added.has(file) ? config : facts.ownerOf(file)) };
}

const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex');

const chunks = <T>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, at) => items.slice(at * size, (at + 1) * size));

/** The code files of the clone as Atlas indexes them: the modules' extensions, without the compiler's own output. */
async function indexOf(clone: Clone, everyFile: boolean): Promise<Indexed> {
  const empty = path.join(clone.base, 'empty');
  fs.mkdirSync(empty);
  const roots = { repoRoot: empty, userDir: path.join(clone.base, 'user'), builtinDir: path.join(ROOT, 'modules'), npmRoots: [] };
  const engine = createGrammarEngine();
  const modules = createModuleHost({ engine, roots });
  try {
    const claimed = new Set(modules.extensions());
    // Regular files only (100644 and 100755): no symbolic link and no submodule of the clone is followed.
    const tracked = (await clone.git(['ls-files', '-z', '--stage']))
      .split('\0')
      .flatMap((line) => /^100(?:644|755) [0-9a-f]+ 0\t(.+)$/s.exec(line)?.[1] ?? [])
      .filter((file) => claimed.has(path.extname(file).toLowerCase()));

    const provider = createTenantProjectProvider(createSourceTree({ runner: clone.runner, repoDir: clone.dir, envOverlay: clone.env }), roots);
    if (provider === undefined) throw new Error('no module names a project model');
    const outputs = await provider.exclude(clone.dir, tracked);

    const pathToHash = new Map<string, string>();
    const symbols = new Map<string, LocatedSymbol[]>();
    const sites = new Map<string, RefSiteKey[]>();
    let symbolCount = 0;
    let siteCount = 0;
    for (const file of tracked.filter((each) => !outputs.has(each)).sort(compareText)) {
      const full = path.join(clone.dir, ...file.split('/'));
      if (fs.statSync(full).size > DEFAULT_INDEXER_CONFIG.maxFileBytes) continue;
      const text = fs.readFileSync(full, 'utf8');
      const outcome = await modules.extract(file, text, hashOf(text));
      if (outcome.kind !== 'facts') continue;
      pathToHash.set(file, hashOf(text));
      for (const symbol of outcome.facts.symbols) {
        symbolCount += 1;
        const key = `${file}\u0000${symbol.name}`;
        const located = { repo: 'trial', path: file, qualifiedName: symbol.qualifiedName ?? symbol.name, kind: symbol.kind, span: symbol.span };
        symbols.set(key, [...(symbols.get(key) ?? []), located]);
      }
      const unique = new Map<string, RefSiteKey>();
      for (const { name, span } of outcome.facts.refSites) unique.set(`${String(span.startLine)}:${String(span.startColumn)}:${name}`, { path: file, span, name });
      siteCount += unique.size;
      sites.set(file, [...unique.values()]);
    }

    const overlay: OverlaySnapshot = { id: 'trial-0', pathToHash };
    const described = await provider({ worktree: clone.dir, overlay });
    const own = described.precise;
    if (own === undefined || own.configs.length === 0) throw new Error('the repository has no tsconfig.json or jsconfig.json');

    const isOwned = (facts: PreciseFacts, file: string): boolean => facts.configs.includes(facts.ownerOf(file) ?? '');
    const unowned = [...pathToHash.keys()].filter((file) => !isOwned(own, file));
    const facts = everyFile && unowned.length > 0 ? withEveryFile(clone, own, unowned) : own;
    const owned = [...pathToHash.keys()].filter((file) => isOwned(facts, file));
    const ofConfig = (config: string): string[] => owned.filter((file) => facts.ownerOf(file) === config);
    const batches = facts.configs.flatMap((config) => chunks(ofConfig(config).flatMap((file) => sites.get(file) ?? []), PRECISE_LIMITS.sitesPerRequest));
    const fileBatches = facts.configs.flatMap((config) => chunks(ofConfig(config), FILES_PER_REQUEST));
    // The edited file: a TypeScript source where there is one, the one with the most sites.
    const typescript = owned.filter((file) => /\.(?:[cm]?ts|tsx)$/.test(file));
    const edited = (typescript.length > 0 ? typescript : owned).reduce<string | undefined>(
      (best, file) => (best === undefined || (sites.get(file)?.length ?? 0) > (sites.get(best)?.length ?? 0) ? file : best),
      undefined,
    );
    if (edited === undefined || batches.length === 0) throw new Error('no reference site is owned by a config');

    return {
      files: pathToHash.size,
      outputs: outputs.size,
      symbolCount,
      siteCount,
      batches,
      fileBatches,
      edit: { path: edited, sites: sites.get(edited) ?? [] },
      overlay,
      context: described.context,
      facts,
      symbols: { find: async () => [], findIn: async (file, name) => symbols.get(`${file}\u0000${name}`) ?? [] },
      added: facts === own ? 0 : unowned.length,
    };
  } finally {
    await modules.dispose();
    await engine.dispose();
  }
}

// ---------------------------------------------------------------------------
// One run of one side
// ---------------------------------------------------------------------------

export interface TrialFailure {
  readonly side: string;
  readonly run: number;
  readonly step: string;
  readonly code: string;
  readonly message: string;
}

/** Answers by place, and what was answered for at all: a site of a request that failed says nothing about its side. */
interface Collected {
  readonly answers: Map<string, Answer>;
  /** The places (sites and edges) or the files (relations) of the requests that completed. */
  readonly done: Set<string>;
}

interface Run {
  readonly side: string;
  readonly run: number;
  readonly load: readonly number[];
  firstMs?: number | undefined;
  passMs?: number | undefined;
  relationsMs?: number | undefined;
  editFirstMs?: number | undefined;
  editPassMs?: number | undefined;
  /** `info().peakRssMb`: what Atlas itself sees. */
  peakMb: number;
  /** The trial's own reading of the worker and everything below it. */
  sampledMb: number;
  native: string;
  readonly sites: Collected;
  readonly relations: Collected;
  readonly edges: Collected;
  /** The sites after the one-line edit. */
  readonly after: Collected;
}

const collected = (): Collected => ({ answers: new Map(), done: new Set() });

/**
 * A repository has hundreds of thousands of sites and each run answers for all of them: one key for each site and one
 * object for each answer are kept, and every run holds the same ones.
 */
interface Shared {
  readonly sites: WeakMap<RefSiteKey, string>;
  readonly answers: Map<string, { readonly key: string; readonly answer: Answer }>;
}

function keep(shared: Shared, into: Collected, answer: Answer): void {
  const full = `${keyOf(answer)}\u0001${answer.targets.join('\u0001')}`;
  let known = shared.answers.get(full);
  if (known === undefined) {
    known = { key: keyOf(answer), answer };
    shared.answers.set(full, known);
  }
  into.answers.set(known.key, known.answer);
}

function siteKeyOf(shared: Shared, site: RefSiteKey): string {
  let key = shared.sites.get(site);
  if (key === undefined) {
    key = keyOf(placeOfSite(site));
    shared.sites.set(site, key);
  }
  return key;
}

const placeOfSite = (site: RefSiteKey): Pick<Answer, 'path' | 'line' | 'column' | 'name'> => ({
  path: site.path,
  line: site.span.startLine + 1,
  column: site.span.startColumn,
  name: site.name,
});

const failureOf = (error: unknown): { code: string; message: string } => {
  const code = error instanceof ResolverFailure ? error.degradedCode : 'error';
  return { code, message: error instanceof Error ? error.message : String(error) };
};

const targetText = (target: { path: string; row: number; col: number; name: string; kind: string; startRow: number; startCol: number; endRow: number; endCol: number }): string =>
  `${endText(target)} ${target.kind} [${String(target.startRow + 1)}:${String(target.startCol)}-${String(target.endRow + 1)}:${String(target.endCol)}]`;

interface Side {
  readonly compiler: TrialCompiler;
  readonly facts: CompilerFacts;
}

async function oneRun(clone: Clone, index: Indexed, shared: Shared, side: Side, run: number, failures: TrialFailure[], log: (line: string) => void): Promise<Run> {
  const { compiler } = side;
  const result: Run = {
    side: compiler.id,
    run,
    load: os.loadavg(),
    peakMb: 0,
    sampledMb: 0,
    native: 'none',
    sites: collected(),
    relations: collected(),
    edges: collected(),
    after: collected(),
  };
  const fail = (step: string, code: string, message: string): void => {
    failures.push({ side: compiler.id, run, step, code, message });
  };

  const runner = createRealRunner({
    builtinShapes: [compilerWorkerShape({ execPath: process.execPath, workerPath: resolveWorkerPath() }), ...(process.platform === 'darwin' ? [processListShape()] : [])],
  });
  const facts: PreciseFacts = { ...index.facts, compiler: side.facts, compilerOf: () => side.facts };

  // What the worker said for the request in hand, taken over only when the request completed.
  let edges: Array<Extract<WireEvent, { dir: 'in' }>['message']> = [];
  const resolver: TypeScriptResolver = createTypeScriptResolver({
    runner,
    worktree: clone.dir,
    ...(compiler.rssLimitMb === undefined ? {} : { rssLimitMb: compiler.rssLimitMb }),
    onWire: (event) => {
      if (event.dir === 'in' && (event.message.t === 'edge' || event.message.t === 'relation')) edges.push(event.message);
    },
  });

  const memory = createNativeMemory({ runner, platform: process.platform });
  let reading = false;
  const sample = async (): Promise<void> => {
    const info = resolver.info();
    if (info === undefined) return;
    result.peakMb = Math.max(result.peakMb, info.peakRssMb);
    result.native = info.nativeMemory;
    if (reading || info.pid === undefined) return;
    reading = true;
    try {
      const sums = await memory.measure(info.pid);
      if (sums !== undefined) result.sampledMb = Math.max(result.sampledMb, sums.workerMb + sums.nativeMb);
    } finally {
      reading = false;
    }
  };
  const timer = setInterval(() => void sample(), SAMPLE_MS);

  /**
   * Asks `sites` and takes over the answers. The milliseconds of the resolver's call alone, without what the trial does
   * with them; undefined when the request failed.
   */
  const ask = async (step: string, overlay: OverlaySnapshot, sites: readonly RefSiteKey[], into: Collected, kept?: Collected): Promise<number | undefined> => {
    edges = [];
    const found: Answer[] = [];
    let took: number;
    const from = performance.now();
    try {
      for await (const item of resolver.resolveScoped(facts, overlay, index.context, sites, index.symbols)) {
        if (isResolverNotice(item)) continue;
        found.push({ ...placeOfSite(item.site), targets: [symbolKey(item.target).split('\u0000').slice(1).join(' ').trim()] });
      }
      took = performance.now() - from;
    } catch (error) {
      const { code, message } = failureOf(error);
      fail(step, code, message);
      return undefined;
    } finally {
      await sample();
    }
    for (const site of sites) {
      into.done.add(siteKeyOf(shared, site));
      kept?.done.add(siteKeyOf(shared, site));
    }
    for (const message of edges) {
      if (message.t !== 'edge') continue;
      const place = { path: message.site.path, line: message.site.row + 1, column: message.site.col, name: message.site.name };
      keep(shared, into, { ...place, targets: message.targets.map(targetText).sort(compareText) });
    }
    if (kept !== undefined) for (const answer of byPlace(found).values()) keep(shared, kept, answer);
    return took;
  };

  /** Every batch: the sum of their calls, or undefined when one failed. */
  const every = async (step: string, overlay: OverlaySnapshot, into: Collected, kept?: Collected): Promise<number | undefined> => {
    let total: number | undefined = 0;
    for (const batch of index.batches) {
      const took = await ask(step, overlay, batch, into, kept);
      total = took === undefined || total === undefined ? undefined : total + took;
    }
    return total;
  };

  const editFile = path.join(clone.dir, ...index.edit.path.split('/'));
  const original = fs.readFileSync(editFile, 'utf8');
  try {
    const first = (index.batches[0] as readonly RefSiteKey[]).slice(0, 1);
    log(`${compiler.id}, run ${String(run)}: first question`);
    const firstMs = await ask('first question', index.overlay, first, collected());
    const answered = resolver.info()?.compiler;
    const expected = side.facts.source;
    if (answered !== undefined && (answered.version !== compiler.version || answered.source !== expected)) {
      fail('first question', 'compiler_fallback', `the ${answered.source} ${answered.version} answered in place of this side`);
      return result;
    }
    result.firstMs = firstMs;
    log(`${compiler.id}, run ${String(run)}: whole pass`);
    result.passMs = await every('whole pass', index.overlay, result.sites, result.edges);

    log(`${compiler.id}, run ${String(run)}: relations`);
    const messages: RelationMessage[] = [];
    let relationsMs: number | undefined = 0;
    for (const files of index.fileBatches) {
      edges = [];
      const from = performance.now();
      try {
        for await (const item of resolver.relationsScoped(facts, index.overlay, index.context, files, index.symbols)) void item;
        if (relationsMs !== undefined) relationsMs += performance.now() - from;
        for (const message of edges) if (message.t === 'relation') messages.push(message);
        for (const file of files) result.relations.done.add(file);
      } catch (error) {
        const { code, message } = failureOf(error);
        fail('relations', code, message);
        relationsMs = undefined;
      }
      await sample();
    }
    result.relationsMs = relationsMs;
    for (const answer of relationAnswers(messages)) result.relations.answers.set(keyOf(answer), answer);

    // One line more at the end of one file: no position of a site moves.
    const added = /\.(?:[cm]?ts|tsx)$/.test(index.edit.path) ? 'export const atlasTrialEdit = 1;' : 'const atlasTrialEdit = 1;';
    const edited = `${original}${original.endsWith('\n') ? '' : '\n'}${added}\n`;
    fs.writeFileSync(editFile, edited);
    const overlay: OverlaySnapshot = { id: 'trial-1', pathToHash: new Map([...index.overlay.pathToHash, [index.edit.path, hashOf(edited)]]) };
    log(`${compiler.id}, run ${String(run)}: after the edit`);
    result.editFirstMs = await ask('question after the edit', overlay, index.edit.sites.slice(0, 1), collected());
    result.editPassMs = await every('pass after the edit', overlay, result.after);
  } finally {
    clearInterval(timer);
    fs.writeFileSync(editFile, original);
    await sample();
    await resolver.close();
  }
  return result;
}

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------

interface Merged {
  readonly answers: Map<string, Answer>;
  readonly done: Set<string>;
  /** Places two completed runs of this side answered differently. */
  readonly unstable: number;
}

/** A side's answers: for each place those of the first run that completed it, and how often a later run disagreed. */
function merge(runs: readonly Collected[], doneKeyOf: (answer: Answer) => string): Merged {
  const answers = new Map<string, Answer>();
  const done = new Set<string>();
  const unstable = new Set<string>();
  for (const run of runs) {
    for (const [key, answer] of run.answers) {
      const known = answers.get(key);
      if (known === undefined) {
        if (done.has(doneKeyOf(answer))) unstable.add(key);
        else answers.set(key, answer);
      } else if (!sameTargets(known.targets, answer.targets)) unstable.add(key);
    }
    for (const [key, known] of answers) if (run.done.has(doneKeyOf(known)) && !run.answers.has(key)) unstable.add(key);
    for (const each of run.done) done.add(each);
  }
  return { answers, done, unstable: unstable.size };
}

/** The answers of one side at the places both sides completed. */
const shared = (side: Merged, other: Merged, doneKeyOf: (answer: Answer) => string): Answer[] =>
  [...side.answers.values()].filter((answer) => side.done.has(doneKeyOf(answer)) && other.done.has(doneKeyOf(answer)));

export interface Answers {
  readonly first: readonly Answer[];
  readonly second: readonly Answer[];
}

export interface TrialResult {
  readonly report: string;
  /** The folder the trial made, when it was kept. */
  readonly folder: string | null;
  readonly sitesAsked: number;
  readonly sites: Comparison;
  readonly relations: Comparison;
  readonly edges: Comparison;
  readonly failures: readonly TrialFailure[];
  /** Every compared answer of both sides. */
  readonly answers: { readonly sites: Answers; readonly relations: Answers; readonly edges: Answers };
  /** The comparisons with every place named, not only the first {@link EXAMPLES}. */
  readonly differences: { readonly sites: Comparison; readonly relations: Comparison; readonly edges: Comparison };
}

const megabytes = (bytes: number): string => (bytes / 1_000_000).toFixed(1);

function bytesUnder(dir: string): number {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) total += fs.statSync(path.join(entry.parentPath, entry.name)).size;
  }
  return total;
}

async function sizeLines(clone: Clone, compilers: readonly TrialCompiler[], registry: boolean): Promise<string[]> {
  const lines = ['Installed on this system (bytes of the files, in MB of 1,000,000 bytes):', '', '| Package | MB |', '|---|---|'];
  const local = compilers.flatMap((compiler) => [compiler.packageDir ?? bundledCompilerDir(), ...(compiler.programDir === undefined ? [] : [compiler.programDir])]);
  for (const dir of local) {
    const { name, version } = manifestOf(dir);
    lines.push(`| \`${name}@${version}\` | ${megabytes(bytesUnder(dir))} |`);
  }
  if (!registry) return [...lines, '', 'The packages of other platforms were not asked for.'];
  const specs: string[] = [];
  for (const compiler of compilers) {
    const { version, optionalDependencies } = manifestOf(compiler.packageDir ?? bundledCompilerDir());
    specs.push(`typescript@${version}`, ...Object.entries(optionalDependencies ?? {}).map(([name, wanted]) => `${name}@${wanted}`));
  }
  lines.push('', 'Published unpacked size, as the npm registry states it. An installation holds `typescript` and, from 7 on, the one package of its platform:', '', '| Package | MB | Files |', '|---|---|---|');
  for (const spec of specs.sort(compareText)) {
    const said = await npm(clone, clone.base, ['view', spec, 'dist.unpackedSize', 'dist.fileCount', '--json']);
    const size = said.ok ? (JSON.parse(said.stdout) as { 'dist.unpackedSize'?: number; 'dist.fileCount'?: number }) : {};
    lines.push(`| \`${spec}\` | ${size['dist.unpackedSize'] === undefined ? 'not read' : megabytes(size['dist.unpackedSize'])} | ${String(size['dist.fileCount'] ?? 'not read')} |`);
  }
  return lines;
}

function lintingLines(compilers: readonly TrialCompiler[]): string[] {
  const lines = ['What each package accepts, according to its own `package.json` as installed here:', '', `| Package | Peer dependency | Range | Optional | ${compilers.map((each) => each.version).join(' | ')} |`, `|---|---|---|---|${compilers.map(() => '---|').join('')}`];
  const from = createRequire(path.join(folderOf('typescript-eslint'), 'package.json'));
  for (const name of ['typescript-eslint', '@typescript-eslint/parser', '@typescript-eslint/typescript-estree']) {
    const manifest = manifestOf(folderOf(name, name === 'typescript-eslint' ? nodeRequire : from));
    for (const [peer, range] of Object.entries(manifest.peerDependencies ?? {})) {
      if (peer === 'eslint') continue;
      // Only the `typescript` peer is the compiler's version under its own name.
      const verdicts = compilers.map((each) => (peer === 'typescript' ? (satisfies(each.version, range) ? 'accepted' : 'not accepted') : '-'));
      const optional = manifest.peerDependenciesMeta?.[peer]?.optional === true ? 'yes' : 'no';
      lines.push(`| \`${name}@${manifest.version}\` | \`${peer}\` | \`${range.replaceAll('|', '\\|')}\` | ${optional} | ${verdicts.join(' | ')} |`);
    }
  }
  return lines;
}

const table = (head: readonly string[], rows: ReadonlyArray<readonly string[]>): string[] => [
  `| ${head.join(' | ')} |`,
  `|${head.map(() => '---|').join('')}`,
  ...rows.map((row) => `| ${row.join(' | ')} |`),
];

const milliseconds = (value: number | undefined): string => (value === undefined ? 'failed' : String(Math.round(value)));

function examplesOf(what: string, comparison: Comparison, ids: readonly [string, string]): string[] {
  const out: string[] = [];
  const sorts = [
    [`only ${ids[0]}`, comparison.onlyFirst],
    [`only ${ids[1]}`, comparison.onlySecond],
    ['different', comparison.different],
  ] as const;
  for (const [title, sort] of sorts) {
    if (sort.count === 0) continue;
    out.push('', `### ${what}, ${title} (${String(sort.examples.length)} of ${String(sort.count)})`, '');
    for (const example of sort.examples) {
      out.push(`- \`${example.path}:${String(example.line)}\` \`${example.name}\``);
      if (example.first.length > 0) out.push(`  - ${ids[0]}: ${example.first.map((target) => `\`${target}\``).join(', ')}`);
      if (example.second.length > 0) out.push(`  - ${ids[1]}: ${example.second.map((target) => `\`${target}\``).join(', ')}`);
    }
  }
  return out;
}

export async function runTrial(options: TrialOptions): Promise<TrialResult> {
  if (!/^[0-9a-f]{40}$/.test(options.commit)) throw new Error('the commit must be a full commit id');
  const log = options.log ?? (() => {});
  const compilers = options.compilers ?? installedCompilers();
  const runs = options.runs ?? 3;
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-typescript-trial-')));
  const keep = options.keep === true;
  try {
    log('cloning');
    const clone = await cloneAt(base, options.repo, options.commit);
    let dependencies = 'left out';
    if (options.install === true) {
      log('installing the dependencies of the clone, running no script');
      dependencies = await installDependencies(clone);
    }
    const sides: Side[] = compilers.map((compiler, at) => ({ compiler, facts: place(clone, compiler, at) }));
    log('indexing');
    const index = await indexOf(clone, options.everyFile === true);

    const failures: TrialFailure[] = [];
    const done: Run[] = [];
    const held: Shared = { sites: new WeakMap(), answers: new Map() };
    for (let run = 1; run <= runs; run += 1) {
      for (const side of sides) done.push(await oneRun(clone, index, held, side, run, failures, log));
    }

    const ids: [string, string] = [compilers[0].id, compilers[1].id];
    const ofSide = (at: 0 | 1): Run[] => done.filter((_, position) => position % 2 === at);
    const compared = (pick: (run: Run) => Collected, doneKeyOf: (answer: Answer) => string) => {
      const first = merge(ofSide(0).map(pick), doneKeyOf);
      const second = merge(ofSide(1).map(pick), doneKeyOf);
      const answers: Answers = { first: shared(first, second, doneKeyOf), second: shared(second, first, doneKeyOf) };
      const full = compareAnswers(answers.first, answers.second, Number.POSITIVE_INFINITY);
      const few = (sort: Sorted): Sorted => ({ count: sort.count, examples: sort.examples.slice(0, EXAMPLES) });
      const comparison: Comparison = { equal: few(full.equal), onlyFirst: few(full.onlyFirst), onlySecond: few(full.onlySecond), different: few(full.different) };
      // The places that agree are counted; only the others are listed in full.
      return { first, second, answers, comparison, full: { ...full, equal: comparison.equal } };
    };
    const sites = compared((run) => run.sites, keyOf);
    const relations = compared((run) => run.relations, (answer) => answer.path);
    const edges = compared((run) => run.edges, keyOf);

    const sitesAsked = index.batches.reduce((sum, batch) => sum + batch.length, 0);
    const bothDone = [...sites.first.done].filter((key) => sites.second.done.has(key));
    const unanswered = bothDone.filter((key) => !sites.first.answers.has(key) && !sites.second.answers.has(key)).length;
    /** Sites whose answer after the appended line is not the answer before it. */
    const changedByEdit = (run: Run): number =>
      [...run.after.done].filter((key) => run.sites.done.has(key) && !sameTargets(run.sites.answers.get(key)?.targets ?? [], run.after.answers.get(key)?.targets ?? [])).length;

    const scrub = (text: string): string => text.replaceAll(base, '<trial folder>').replaceAll(ROOT, '<atlas>').replaceAll(os.homedir(), '~');
    const machine = budgetFor();
    const source = /^(?:https?|ssh|git):\/\//.test(options.repo) ? options.repo : 'a local repository';
    const lines: string[] = [
      '# Trial of two TypeScript compilers on one repository',
      '',
      `- Repository: ${source}, commit \`${options.commit}\`, a fresh clone with hooks off`,
      `- Sides: ${ids[0]} as Atlas ships it, and ${ids[1]} copied into the clone as its own compiler with the native program of this platform`,
      `- System: ${os.type()} ${os.release()} (${os.arch()}), ${String(Math.round(os.totalmem() / 1024 ** 3))} GB memory, Node ${process.version}`,
      `- Dependencies of the clone: ${dependencies}`,
      `- Index: ${String(index.files)} code files (${String(index.outputs)} compiler outputs left out), ${String(index.symbolCount)} symbols, ${String(index.siteCount)} reference sites`,
      index.added === 0
        ? `- Asked: ${String(sitesAsked)} sites, those in files a config includes. The other ${String(index.siteCount - sitesAsked)} are in files no config includes, which Atlas does not send to a compiler.`
        : `- Asked: ${String(sitesAsked)} sites: those in files the repository's configs include and those of the files the trial's own config adds.`,
      `- Configs: ${index.facts.configs.map((config) => `\`${config}\``).join(', ')}`,
      ...(index.added === 0
        ? []
        : [`- \`${PLACE}/every-file.json\` is not of the repository: the trial wrote it to ask ${String(index.added)} files that no config includes, with the settings of the first config and \`allowJs\`. Atlas does not ask them in the repository as it is.`]),
      `- Runs: ${String(runs)} for each side, in turn, each with a new worker. One compiler ran at a time.`,
      `- Limits of the product: ${String(PRECISE_DEFAULTS.requestTimeoutMs)} ms for a request, ${String(PRECISE_DEFAULTS.startTimeoutMs)} ms for a start, ${String(machine.rssLimitMb)} MB for a worker and its native program, ${String(machine.heapMb)} MB of V8 heap, ${String(PRECISE_LIMITS.sitesPerRequest)} sites in a request`,
      '',
      '## Time',
      '',
      `Milliseconds of the resolver's calls (messages, the compiler and the mapping to symbols of the index; not the indexing and not the trial's own work). The first question starts the worker and builds the program of one config. The edit appends one line to \`${index.edit.path}\`; the question after it is one site of that file. The load is that of the machine before the run (1, 5 and 15 minutes).`,
      '',
      ...table(
        ['Run', 'Side', 'Load before', 'First question', 'Whole pass', 'Relations', 'Question after the edit', 'Pass after the edit'],
        done.map((run) => [
          String(run.run),
          run.side,
          run.load.map((load) => load.toFixed(2)).join(', '),
          milliseconds(run.firstMs),
          milliseconds(run.passMs),
          milliseconds(run.relationsMs),
          milliseconds(run.editFirstMs),
          milliseconds(run.editPassMs),
        ]),
      ),
      '',
      '## Memory',
      '',
      `Peak resident memory of the worker and every process below it, in MB. \`info()\` is what Atlas itself sees (plan 06-25): without a native program it is read at the end of each request, with one also once a second while a request runs. The sampled number is the trial's own reading every ${String(SAMPLE_MS)} ms, the same for both sides. A peak shorter than the interval can be missed by both.`,
      '',
      ...table(
        ['Run', 'Side', '`info().peakRssMb`', 'Sampled', 'Native program'],
        done.map((run) => [String(run.run), run.side, String(Math.round(run.peakMb)), run.sampledMb === 0 ? 'not read' : String(Math.round(run.sampledMb)), run.native]),
      ),
      '',
      '## Differences',
      '',
      `A reference site is compared by the declarations the compiler gives for it (path, line, column, name, kind and extent), a relation by its declaring end, kind and target. An edge is what Atlas would keep: the declaration mapped to a symbol of the index. Only places both sides completed are compared.`,
      '',
      ...table(
        ['What', 'Equal', `Only ${ids[0]}`, `Only ${ids[1]}`, 'Different'],
        (
          [
            ['Reference sites', sites],
            ['Relations', relations],
            ['Edges', edges],
          ] as const
        ).map(([what, each]) => [what, String(each.comparison.equal.count), String(each.comparison.onlyFirst.count), String(each.comparison.onlySecond.count), String(each.comparison.different.count)]),
      ),
      '',
      `- Sites both sides completed and neither answered: ${String(unanswered)}`,
      `- Sites asked and not compared because a side did not complete them: ${String(sitesAsked - bothDone.length)}`,
      `- Places two runs of one side answered differently (sites, relations, edges): ${ids[0]} ${String(sites.first.unstable)}, ${String(relations.first.unstable)}, ${String(edges.first.unstable)}; ${ids[1]} ${String(sites.second.unstable)}, ${String(relations.second.unstable)}, ${String(edges.second.unstable)}`,
      `- Sites whose answer changed after the appended line, by run: ${done.map((run) => `${run.side} run ${String(run.run)}: ${String(changedByEdit(run))}`).join('; ')}`,
      ...examplesOf('Sites', sites.comparison, ids),
      ...examplesOf('Relations', relations.comparison, ids),
      ...examplesOf('Edges', edges.comparison, ids),
      '',
      '## Failures',
      '',
    ];
    if (failures.length === 0) lines.push('None: no request failed, ran out of time or out of memory, and each side answered with its own compiler.');
    else {
      const counted = new Map<string, number>();
      for (const each of failures) {
        const key = [each.side, String(each.run), each.step, `\`${each.code}\``, scrub(each.message)].join('\u0000');
        counted.set(key, (counted.get(key) ?? 0) + 1);
      }
      lines.push(...table(['Side', 'Run', 'Step', 'Code', 'Message', 'Requests'], [...counted].map(([key, count]) => [...key.split('\u0000'), String(count)])));
    }
    log('sizes');
    lines.push('', '## Size', '', ...(await sizeLines(clone, compilers, options.registry === true)));
    lines.push('', '## Linting', '', ...lintingLines(compilers));
    lines.push(
      '',
      '## What each choice changes',
      '',
      '- The bundled version serves a project without a TypeScript of its own, a project on 7.0.x, one on another major than 6 or 7, and one whose own compiler cannot be loaded or started (D-28). A project on 6.x or on 7.1 or later is answered by its own compiler either way.',
      `- Bundling ${ids[1]} would answer those projects with ${ids[1]} and a native program that the package brings for each platform. Keeping ${ids[0]} leaves their answers as they are.`,
      '- `typescript-eslint` and the ESLint worker of a project stay on the TypeScript those accept (see Linting), whatever Atlas bundles.',
      '',
    );
    return {
      report: lines.join('\n'),
      folder: keep ? base : null,
      sitesAsked,
      sites: sites.comparison,
      relations: relations.comparison,
      edges: edges.comparison,
      failures,
      answers: { sites: sites.answers, relations: relations.answers, edges: edges.answers },
      differences: { sites: sites.full, relations: relations.full, edges: edges.full },
    };
  } finally {
    if (!keep) fs.rmSync(base, { recursive: true, force: true, maxRetries: 3 });
  }
}

// ---------------------------------------------------------------------------
// The command
// ---------------------------------------------------------------------------

interface Arguments {
  readonly options: TrialOptions;
  readonly out: string | undefined;
}

function argumentsOf(argv: readonly string[]): Arguments | null {
  const options: { -readonly [K in keyof TrialOptions]: TrialOptions[K] } = { repo: DEFAULT_REPO, commit: DEFAULT_COMMIT, runs: 3, install: true, registry: true, keep: false };
  let out: string | undefined;
  for (let at = 0; at < argv.length; at += 1) {
    const flag = argv[at];
    if (flag === '--keep') options.keep = true;
    else if (flag === '--every-file') options.everyFile = true;
    else if (flag === '--no-install') options.install = false;
    else if (flag === '--no-registry') options.registry = false;
    else {
      const value = argv[(at += 1)];
      if (value === undefined) return null;
      if (flag === '--repo') options.repo = value;
      else if (flag === '--commit') options.commit = value;
      else if (flag === '--runs' && /^[1-9][0-9]*$/.test(value)) options.runs = Number(value);
      else if (flag === '--out') out = value;
      else return null;
    }
  }
  return { options, out };
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  return entry !== undefined && import.meta.url === pathToFileURL(fs.realpathSync(entry)).href;
}

if (isEntryPoint()) {
  const parsed = argumentsOf(process.argv.slice(2));
  if (parsed === null) {
    process.stderr.write(`${USAGE}\n`);
    process.exitCode = 2;
  } else {
    const result = await runTrial({ ...parsed.options, log: (line) => void process.stderr.write(`${new Date().toISOString()} ${line}\n`) });
    if (parsed.out !== undefined) {
      fs.mkdirSync(parsed.out, { recursive: true });
      fs.writeFileSync(path.join(parsed.out, 'report.md'), result.report);
      fs.writeFileSync(path.join(parsed.out, 'trial.json'), JSON.stringify({ sitesAsked: result.sitesAsked, failures: result.failures, differences: result.differences }));
    }
    process.stdout.write(result.report);
    if (result.folder !== null) process.stderr.write(`kept: ${result.folder}\n`);
  }
}
