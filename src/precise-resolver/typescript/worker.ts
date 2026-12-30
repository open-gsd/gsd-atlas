/**
 * The compiler process (plan 03-23, D-07, D-12, D-13, research Pattern 1).
 *
 * Started only through the CommandRunner by the exact built-in shape of plan 03-19, with no repository input in its
 * argument list. It reads newline-delimited JSON requests on stdin and writes responses on stdout (protocol.ts). The
 * parent chooses the compiler and sends its directory as data: the project's own TypeScript when the project has 6.x or
 * a 7 with the published synchronous interface (D-28), the bundled 6.0.3 otherwise. A project compiler that cannot be
 * loaded or started is replaced by the bundled one, and `ready` says so. Only this process loads a compiler (this file the
 * TypeScript 6 side, worker-7.ts the 7 side); the host process never does (TSM-05).
 *
 * For TypeScript 6 there is one `ts.Program` per owner config, created lazily with `ts.createProgram` (no language service, no tsserver, no
 * tsconfig plugins; Pitfall 10, ADR 4 decision 5). A site is resolved only when the identifier at its converted offset
 * has the site's name; otherwise it is skipped, never guessed (Pitfall 3). Offsets come from positions.ts, not from the
 * compiler's line map. The process exits when stdin ends, so a dead host leaves no orphan.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type ts from 'typescript';
import { publishesSync7 } from '../../project-model/index.ts';
import { MEMORY_DEFAULTS, PROGRAM_EVICT_FRACTION } from './budget.ts';
import { lineStarts, offsetOf, positionOf, stripBom } from './positions.ts';
import { PRECISE_LIMITS, encodeResponse, parseRequest } from './protocol.ts';
import type { Request, Response, Site, Target } from './protocol.ts';
import { collectRelations } from './relations.ts';
import type { FoundRelation } from './relations.ts';
import { startSampler } from './sampler.ts';

/** The compiler API. Exported as a type only, so `relations.ts` can derive its types from it without loading the compiler. */
export type Compiler = typeof ts;

/** Declarations one site may report; a symbol with more (a heavily merged interface) is cut here. */
const MAX_TARGETS = 64;

/** Why a side cannot answer for a config: the code and fixed text of the protocol's `error` message. */
export interface BackendFailure {
  readonly code: string;
  readonly message: string;
}

/**
 * One compiler's side of this process: TypeScript 6 here, TypeScript 7 in worker-7.ts. The loop asks only for configs the
 * worker was told about.
 */
export interface CompilerBackend {
  /** Calls `answer` for each site of `sites` that has a declaration inside the worktree. */
  resolve(config: string, sites: readonly Site[], answer: (site: Site, targets: Target[]) => void): BackendFailure | undefined;
  /** Calls `found` for each relation of the declarations in `files`, and counts the files that had one. */
  relations(config: string, files: readonly string[], found: (relation: FoundRelation) => void): { readonly answered: number } | BackendFailure;
  /** Repo-relative paths that changed or left since the last request. `added` are those of `changed` that are new. */
  update(changed: readonly string[], removed: readonly string[], added?: readonly string[]): void;
  /** The programs held and, where the side can tell, the source files read since the last call. */
  status(): { readonly programs: number; readonly reads?: number };
  close(): void;
}

interface FileInfo {
  readonly body: string;
  /** How many characters the compiler's text has before the text positions refer to (1 with a BOM it kept, else 0). */
  readonly shift: number;
  readonly starts: readonly number[];
}

/** What an `update` told a held program: the files to read again, the files that left, and whether the root files may differ. */
interface Dirty {
  /** Absolute file names (case-folded where the file system folds them) the compiler must read again. */
  readonly changed: Set<string>;
  readonly removed: Set<string>;
  /** True when the set of root files may differ (a new or removed source file): the config is parsed again. */
  reparse: boolean;
  /** True when a path the program does not hold was reported: it may be new, and an import that failed before may now resolve. */
  added: boolean;
}

interface ProgramEntry {
  readonly program: ts.Program;
  readonly checker: ts.TypeChecker;
  readonly files: Map<string, FileInfo>;
  /** What the program was made from, so a rebuild with no config change does not parse the config again. */
  readonly rootNames: readonly string[];
  readonly options: ts.CompilerOptions;
  readonly projectReferences: readonly ts.ProjectReference[] | undefined;
  /** Set by `update`, applied at the next use of the program. */
  dirty: Dirty | undefined;
}

if (process.env['GSD_ATLAS_WORKER'] !== '1') {
  process.stderr.write('typescript worker: started outside the compiler worker shape\n');
  process.exit(2);
}

const nodeRequire = createRequire(import.meta.url);

/** The TypeScript 6 compiler, when that side answers. */
let compiler: Compiler | undefined;
/** The side that answers, chosen once by `init`. */
let backend: CompilerBackend | undefined;
let rootDir = '';
let rootPosix = '';
let known = new Set<string>();
const programs = new Map<string, ProgramEntry>();
let samplerRunning = false;
/** The RSS limit the parent gave this worker, in bytes; undefined for a worker started without a sampler. */
let rssLimitBytes: number | undefined;

const send = (message: Response): void => {
  process.stdout.write(encodeResponse(message));
};

const fail = (id: number | null, code: string, message: string): void => {
  send({ t: 'error', id, code, message });
};

const toPosix = (value: string): string => value.split(path.sep).join('/');

function loadCompiler(dir: string): Compiler | undefined {
  try {
    const loaded = nodeRequire(dir) as Partial<Compiler> & { default?: Partial<Compiler> };
    const candidate = (typeof loaded.createProgram === 'function' ? loaded : loaded.default) as Compiler | undefined;
    if (candidate === undefined || typeof candidate.createProgram !== 'function' || typeof candidate.version !== 'string') return undefined;
    return candidate;
  } catch {
    return undefined;
  }
}

/**
 * The version of the compiler package in `dir` when it is a TypeScript that publishes the 7 interface (D-28), else
 * undefined. Its package.json is read as data: nothing of the package is loaded to decide.
 */
function sevenVersion(dir: string): string | undefined {
  try {
    const manifest = JSON.parse(stripBom(readFileSync(path.join(dir, 'package.json'), 'utf8'))) as { version?: unknown; exports?: unknown };
    const { version, exports: published } = manifest;
    if (typeof version !== 'string' || typeof published !== 'object' || published === null) return undefined;
    return publishesSync7({ version, exportKeys: Object.keys(published) }) ? version : undefined;
  } catch {
    return undefined;
  }
}

interface Chosen {
  readonly side: CompilerBackend;
  readonly version: string;
}

/** The project's compiler in `dir`, or undefined when it cannot be used. A 7 is never loaded as a 6. */
async function projectCompiler(dir: string): Promise<Chosen | undefined> {
  const seven = sevenVersion(dir);
  if (seven !== undefined) {
    const { createSevenBackend } = await import('./worker-7.ts');
    const side = createSevenBackend(dir, rootDir);
    return side === undefined ? undefined : { side, version: seven };
  }
  const loaded = loadCompiler(dir);
  return loaded === undefined ? undefined : { side: sixBackend(loaded), version: loaded.version };
}

async function init(message: Extract<Request, { t: 'init' }>): Promise<void> {
  rootDir = path.resolve(message.worktreeRoot);
  rootPosix = toPosix(rootDir);
  known = new Set(message.configs);
  // The memory watch (plan 03-27, D-21): a thread of this process that ends it past the RSS limit. It starts before the
  // compiler loads, so loading a compiler into a budget that cannot hold it is stopped too; the V8 heap flag of the exact
  // worker shape is the backstop. Absent only for a worker started by a test that wants the heap flag alone.
  if (message.rssLimitMb !== undefined) rssLimitBytes = message.rssLimitMb * 1_048_576;
  if (message.rssLimitMb !== undefined && !samplerRunning) {
    startSampler({ rssLimitMb: message.rssLimitMb, sampleMs: message.sampleMs ?? MEMORY_DEFAULTS.sampleMs });
    samplerRunning = true;
  }
  let source: 'project' | 'bundled' = 'project';
  let chosen = message.compilerDir === null ? undefined : await projectCompiler(message.compilerDir);
  if (chosen === undefined) {
    source = 'bundled';
    const bundled = loadCompiler(message.bundledDir);
    if (bundled !== undefined) chosen = { side: sixBackend(bundled), version: bundled.version };
  }
  if (chosen === undefined) {
    fail(null, 'compiler_unavailable', 'no usable TypeScript compiler could be loaded');
    return;
  }
  backend = chosen.side;
  send({ t: 'ready', compiler: { version: chosen.version, source }, rssMb: process.memoryUsage().rss / 1_048_576, pid: process.pid, sampler: samplerRunning });
}

/** Source files read from disk since the last report (a rebuild with the old program reads only the files that changed). */
let readsSinceReport = 0;

const takeReads = (): number => {
  const reads = readsSinceReport;
  readsSinceReport = 0;
  return reads;
};

/** A file name as the compiler compares it: folded where the file system folds names. */
function fold(api: Compiler, name: string): string {
  return api.sys.useCaseSensitiveFileNames ? name : name.toLowerCase();
}

/**
 * The compiler's host with one change (plan 03-29): a file the previous program already holds, and that `invalid` does not
 * name, is that program's own `SourceFile` object, not a new read. The compiler then sees an unchanged file and reuses what it
 * knows about it (its binding, its resolved imports), so a rebuild after one edit reads one file. Everything else is the
 * compiler's own default host, so a first build reads exactly what it always did.
 */
function cachingHost(api: Compiler, options: ts.CompilerOptions, previous: ts.Program | undefined, invalid: ReadonlySet<string>): ts.CompilerHost {
  const host = api.createCompilerHost(options);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, languageVersionOrOptions, onError, shouldCreateNewSourceFile) => {
    const held = invalid.has(fold(api, fileName)) ? undefined : previous?.getSourceFile(fileName);
    if (held !== undefined) return held;
    readsSinceReport += 1;
    return read(fileName, languageVersionOrOptions, onError, shouldCreateNewSourceFile);
  };
  return host;
}

/** The config's root files, options and references, or undefined when the config cannot be read. */
function parseConfig(api: Compiler, config: string): { rootNames: readonly string[]; options: ts.CompilerOptions; projectReferences: readonly ts.ProjectReference[] | undefined } | undefined {
  const host: ts.ParseConfigFileHost = {
    ...api.sys,
    useCaseSensitiveFileNames: api.sys.useCaseSensitiveFileNames,
    getCurrentDirectory: () => rootDir,
    onUnRecoverableConfigFileDiagnostic: () => {},
  };
  const parsed = api.getParsedCommandLineOfConfigFile(path.join(rootDir, config), {}, host);
  if (parsed === undefined) return undefined;
  return { rootNames: parsed.fileNames, options: { ...parsed.options, noEmit: true }, projectReferences: parsed.projectReferences };
}

const sameRoots = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((name, index) => name === b[index]);

/**
 * A program for `config`. Without `previous` it is made from the files on disk. With `previous` (a held program that `update`
 * marked) it is made from the old program: the files named dirty are read again, every other file is the old program's own,
 * and the config is parsed again only when a source file may have been added or removed. Returns `previous` itself when the
 * update turned out to change nothing the program is made of (a file outside the project), and undefined when the config can
 * no longer be read.
 */
function createEntry(config: string, previous?: ProgramEntry): ProgramEntry | undefined {
  const api = compiler as Compiler;
  const dirty = previous?.dirty;
  let roots: { readonly rootNames: readonly string[]; readonly options: ts.CompilerOptions; readonly projectReferences: readonly ts.ProjectReference[] | undefined };
  let rootsChanged = false;
  if (previous !== undefined && dirty?.reparse !== true) {
    roots = previous;
  } else {
    const parsed = parseConfig(api, config);
    if (parsed === undefined) return undefined;
    rootsChanged = previous !== undefined && !sameRoots(previous.rootNames, parsed.rootNames);
    roots = parsed;
  }
  if (previous !== undefined && !rootsChanged && dirty !== undefined && dirty.changed.size === 0 && dirty.removed.size === 0 && !dirty.added) {
    previous.dirty = undefined;
    return previous;
  }
  // A source file that appeared or went away can change what an unchanged file's imports mean, so those are resolved again.
  const resolutionsChanged = rootsChanged || (dirty?.added ?? false) || (dirty?.removed.size ?? 0) > 0;
  const invalid = new Set<string>([...(dirty?.changed ?? []), ...(dirty?.removed ?? [])]);
  const host = cachingHost(api, roots.options, previous?.program, invalid);
  if (resolutionsChanged) host.hasInvalidatedResolutions = () => true;
  const program = api.createProgram({
    rootNames: [...roots.rootNames],
    options: roots.options,
    host,
    ...(roots.projectReferences === undefined ? {} : { projectReferences: [...roots.projectReferences] }),
    ...(previous === undefined ? {} : { oldProgram: previous.program }),
  });
  // The line tables of the files that did not change are still right.
  const files = new Map<string, FileInfo>();
  if (previous !== undefined) for (const [name, info] of previous.files) if (!invalid.has(fold(api, name))) files.set(name, info);
  return {
    program,
    checker: program.getTypeChecker(),
    files,
    rootNames: roots.rootNames,
    options: roots.options,
    projectReferences: roots.projectReferences,
    dirty: undefined,
  };
}

function infoOf(entry: ProgramEntry, file: ts.SourceFile): FileInfo {
  let info = entry.files.get(file.fileName);
  if (info === undefined) {
    const body = stripBom(file.text);
    info = { body, shift: file.text.length - body.length, starts: lineStarts(body) };
    entry.files.set(file.fileName, info);
  }
  return info;
}

/** The identifier that starts exactly at `at`, found by walking children; no line map of the compiler is used. */
function identifierAt(api: Compiler, file: ts.SourceFile, at: number): ts.Identifier | ts.PrivateIdentifier | undefined {
  let node: ts.Node = file;
  for (;;) {
    let next: ts.Node | undefined;
    api.forEachChild(node, (child) => {
      if (child.pos <= at && at < child.end) {
        next = child;
        return true;
      }
      return undefined;
    });
    if (next === undefined) break;
    node = next;
  }
  if ((api.isIdentifier(node) || api.isPrivateIdentifier(node)) && node.getStart(file) === at) return node;
  return undefined;
}

/** The repository-relative POSIX path of a declaration's file, or undefined when it is a library, a dependency or outside the worktree. */
function repoPathOf(entry: ProgramEntry, file: ts.SourceFile): string | undefined {
  if (entry.program.isSourceFileDefaultLibrary(file) || entry.program.isSourceFileFromExternalLibrary(file)) return undefined;
  const name = toPosix(file.fileName);
  if (name.split('/').includes('node_modules')) return undefined;
  if (name !== rootPosix && !name.startsWith(`${rootPosix}/`)) return undefined;
  const relative = name.slice(rootPosix.length + 1);
  return relative === '' ? undefined : relative;
}

function symbolOf(api: Compiler, entry: ProgramEntry, node: ts.Identifier | ts.PrivateIdentifier): ts.Symbol | undefined {
  const { checker } = entry;
  let symbol: ts.Symbol | undefined;
  if (api.isIdentifier(node) && api.isShorthandPropertyAssignment(node.parent) && node.parent.name === node) {
    symbol = checker.getShorthandAssignmentValueSymbol(node.parent);
  } else {
    symbol = checker.getSymbolAtLocation(node);
  }
  if (symbol === undefined) return undefined;
  if ((symbol.flags & api.SymbolFlags.Alias) !== 0) {
    try {
      symbol = checker.getAliasedSymbol(symbol);
    } catch {
      return undefined;
    }
  }
  return symbol;
}

/** The name token of a declaration as a target, or undefined for a library, a dependency, a file outside the worktree or a name that is no identifier. */
function targetOfDeclaration(api: Compiler, entry: ProgramEntry, declaration: ts.Declaration): Target | undefined {
  const nameNode = api.getNameOfDeclaration(declaration);
  if (nameNode === undefined || !(api.isIdentifier(nameNode) || api.isPrivateIdentifier(nameNode))) return undefined;
  const file = declaration.getSourceFile();
  const repoPath = repoPathOf(entry, file);
  if (repoPath === undefined) return undefined;
  const info = infoOf(entry, file);
  const start = nameNode.getStart(file) - info.shift;
  if (start < 0) return undefined;
  const { row, col } = positionOf(info.starts, start);
  // The node's own extent (JSDoc excluded, modifiers and decorators included): the host needs it to tell the grammar symbol that
  // is this declaration from one that only holds the name token (identity.ts).
  const from = positionOf(info.starts, Math.max(0, declaration.getStart(file) - info.shift));
  const to = positionOf(info.starts, Math.max(0, declaration.getEnd() - info.shift));
  return {
    path: repoPath,
    row,
    col,
    name: nameNode.text,
    kind: api.SyntaxKind[declaration.kind] ?? 'Unknown',
    startRow: from.row,
    startCol: from.col,
    endRow: to.row,
    endCol: to.col,
  };
}

function targetsOf(api: Compiler, entry: ProgramEntry, symbol: ts.Symbol): Target[] {
  const out: Target[] = [];
  const seen = new Set<string>();
  for (const declaration of symbol.declarations ?? []) {
    const target = targetOfDeclaration(api, entry, declaration);
    if (target === undefined) continue;
    const key = `${target.path}\u0000${String(target.row)}\u0000${String(target.col)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(target);
    if (out.length >= MAX_TARGETS) break;
  }
  return out;
}

function resolveSite(api: Compiler, entry: ProgramEntry, site: Site): Target[] {
  const file = entry.program.getSourceFile(`${rootPosix}/${site.path}`);
  if (file === undefined) return [];
  const info = infoOf(entry, file);
  const offset = offsetOf(info.starts, site.row, site.col);
  if (offset === undefined || info.body.slice(offset, offset + site.name.length) !== site.name) return [];
  const node = identifierAt(api, file, offset + info.shift);
  if (node === undefined || node.text !== site.name) return [];
  const symbol = symbolOf(api, entry, node);
  return symbol === undefined ? [] : targetsOf(api, entry, symbol);
}

/**
 * Programs are kept most recently used first (the Map's insertion order is the recency order). Once the process passes
 * `PROGRAM_EVICT_FRACTION` of its RSS limit the least recently used programs are dropped, never `keep`, the program a
 * request is using (research Pitfall 4 and 8: an incremental update holds the old and the new program, and a repository
 * such as gsd-pi has several large configs). V8 gives memory back later than the drop, so the RSS read here may stay high
 * for a while; the rule then drops every older program, which costs a rebuild and never a wrong answer.
 */
function trimPrograms(keep: string | undefined): void {
  if (rssLimitBytes === undefined) return;
  const threshold = rssLimitBytes * PROGRAM_EVICT_FRACTION;
  while (process.memoryUsage.rss() > threshold) {
    let victim: string | undefined;
    for (const config of programs.keys()) {
      if (config !== keep) {
        victim = config;
        break;
      }
    }
    if (victim === undefined) return;
    programs.delete(victim);
  }
}

/** True once the process is past `PROGRAM_EVICT_FRACTION` of its RSS limit: not the time to hold an old and a new program at once. */
const underPressure = (): boolean => rssLimitBytes !== undefined && process.memoryUsage.rss() > rssLimitBytes * PROGRAM_EVICT_FRACTION;

/** The program of an owner config, or undefined when the config can no longer be read. */
function programFor(config: string): ProgramEntry | undefined {
  let entry = programs.get(config);
  let previous: ProgramEntry | undefined;
  if (entry?.dirty !== undefined) {
    // An update marked this program (plan 03-29). Past the memory rule the old program goes first and the new one is built from
    // the files on disk; otherwise the new one is built from the old one, which then ends (research Pitfall 4: the transient
    // double of an incremental update is what the limit is for).
    if (underPressure()) programs.delete(config);
    else previous = entry;
    entry = undefined;
  }
  if (entry === undefined) {
    if (previous === undefined) programs.delete(config);
    // Room first: building a program while the process is already large is what the limit is for.
    trimPrograms(config);
    entry = createEntry(config, previous);
    if (entry === undefined) {
      programs.delete(config);
      return undefined;
    }
    programs.delete(config);
    programs.set(config, entry);
    trimPrograms(config);
  } else {
    // Most recently used: re-insert at the end.
    programs.delete(config);
    programs.set(config, entry);
  }
  return entry;
}

/**
 * Plan 03-29 (TSM-06): remember what changed in the programs this worker holds. Nothing is rebuilt here; each marked program is
 * rebuilt from its old self when a request next uses it, so a burst of updates costs one rebuild and a program nobody asks about
 * costs none. A program the worker does not hold (never built, or dropped by the memory rule) needs no mark: it is built from
 * the files on disk when it is needed. A path no held program contains is only a hint that a source file may have been added.
 */
function update(api: Compiler, changed: readonly string[], removed: readonly string[]): void {
  const absolute = (rel: string): string => fold(api, `${rootPosix}/${rel}`);
  for (const [config, entry] of [...programs]) {
    // A changed config may mean other options: that program ends and is built from the files when it is next needed.
    if (changed.includes(config)) {
      programs.delete(config);
      continue;
    }
    const holds = (rel: string): boolean => entry.program.getSourceFile(`${rootPosix}/${rel}`) !== undefined;
    const mark: Dirty = entry.dirty ?? { changed: new Set<string>(), removed: new Set<string>(), reparse: false, added: false };
    for (const rel of changed) {
      if (holds(rel)) {
        mark.changed.add(absolute(rel));
      } else {
        mark.reparse = true;
        mark.added = true;
      }
    }
    for (const rel of removed) {
      if (holds(rel)) {
        mark.removed.add(absolute(rel));
        mark.reparse = true;
      }
    }
    if (mark.changed.size > 0 || mark.removed.size > 0 || mark.added) entry.dirty = mark;
  }
}

const CONFIG_UNREADABLE: BackendFailure = { code: 'config_unreadable', message: 'the config could not be read' };

/** The TypeScript 6 side: the project's own 6.x or the bundled compiler, over the programs this process holds. */
function sixBackend(api: Compiler): CompilerBackend {
  compiler = api;
  return {
    resolve(config, sites, answer) {
      const entry = programFor(config);
      if (entry === undefined) return CONFIG_UNREADABLE;
      for (const site of sites) {
        const targets = resolveSite(api, entry, site);
        if (targets.length > 0) answer(site, targets);
      }
      trimPrograms(config);
      return undefined;
    },
    // The relations of the classes and interfaces declared in the requested files (plan 03-25).
    relations(config, files, found) {
      const entry = programFor(config);
      if (entry === undefined) return CONFIG_UNREADABLE;
      let answered = 0;
      for (const file of files) {
        const source = entry.program.getSourceFile(`${rootPosix}/${file}`);
        if (source === undefined) continue;
        const relations = collectRelations(entry.checker, source, {
          api,
          targetOf: (declaration) => targetOfDeclaration(api, entry, declaration),
          maxDeclarations: MAX_TARGETS,
        });
        if (relations.length > 0) answered += 1;
        for (const relation of relations) found(relation);
      }
      trimPrograms(config);
      return { answered };
    },
    update: (changed, removed) => update(api, changed, removed),
    status: () => ({ programs: programs.size, reads: takeReads() }),
    close: () => programs.clear(),
  };
}

/** The side that answers for `config`, or undefined after the reason it cannot has been reported for request `id`. */
function backendFor(id: number, config: string): CompilerBackend | undefined {
  if (backend === undefined) {
    fail(id, 'not_initialized', 'the worker has not been initialized');
    return undefined;
  }
  if (!known.has(config)) {
    fail(id, 'unknown_config', 'the config is not one the worker was told about');
    return undefined;
  }
  return backend;
}

/** What a finished request reports besides its counts: the programs held, the resident memory and the files read (observation only). */
const status = (side: CompilerBackend): { programs: number; rssMb: number; reads?: number } => ({ ...side.status(), rssMb: process.memoryUsage.rss() / 1_048_576 });

function relations(message: Extract<Request, { t: 'relations' }>): void {
  const side = backendFor(message.id, message.config);
  if (side === undefined) return;
  const result = side.relations(message.config, message.files, (item) => send({ t: 'relation', id: message.id, from: item.from, to: item.to, relation: item.relation }));
  if ('code' in result) {
    fail(message.id, result.code, result.message);
    return;
  }
  send({ t: 'done', id: message.id, asked: message.files.length, answered: result.answered, ...status(side) });
}

function resolve(message: Extract<Request, { t: 'resolve' }>): void {
  const side = backendFor(message.id, message.config);
  if (side === undefined) return;
  let answered = 0;
  const failure = side.resolve(message.config, message.sites, (site, targets) => {
    answered += 1;
    send({ t: 'edge', id: message.id, site, targets });
  });
  if (failure !== undefined) {
    fail(message.id, failure.code, failure.message);
    return;
  }
  send({ t: 'done', id: message.id, asked: message.sites.length, answered, ...status(side) });
}

async function handle(line: string): Promise<void> {
  const parsed = parseRequest(line, PRECISE_LIMITS.maxLineBytes);
  if (!parsed.ok) {
    fail(null, 'bad_request', parsed.message);
    return;
  }
  const message = parsed.value;
  try {
    switch (message.t) {
      case 'init':
        await init(message);
        return;
      case 'resolve':
        resolve(message);
        return;
      case 'relations':
        relations(message);
        return;
      case 'update':
        if (backend === undefined) {
          fail(message.id, 'not_initialized', 'the worker has not been initialized');
          return;
        }
        backend.update(message.changed, message.removed, message.added);
        send({ t: 'done', id: message.id, asked: 0, answered: 0, ...status(backend) });
        return;
      case 'ping':
        send({ t: 'done', id: message.id, asked: 0, answered: 0 });
        return;
    }
  } catch (error) {
    // The text of an exception can carry file content, so only its class name leaves the process.
    const name = error instanceof Error ? error.name : 'Error';
    fail('id' in message ? message.id : null, 'internal', `the worker failed while handling a request (${name})`);
  }
}

// Requests are handled one at a time, in order: `init` may have to import the TypeScript 7 side, and what follows it waits.
// stdin ends when the parent closes it or dies: exit then.
let queue = Promise.resolve();
let pending = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
  pending += chunk;
  for (let at = pending.indexOf('\n'); at !== -1; at = pending.indexOf('\n')) {
    const line = pending.slice(0, at);
    pending = pending.slice(at + 1);
    if (line.trim() !== '') queue = queue.then(() => handle(line));
  }
  if (Buffer.byteLength(pending, 'utf8') > PRECISE_LIMITS.maxLineBytes) {
    fail(null, 'line_too_long', 'a request line was longer than the limit');
    process.exit(3);
  }
});
process.stdin.on('end', () => {
  void queue.then(() => {
    backend?.close();
    process.exit(0);
  });
});
process.on('SIGTERM', () => process.exit(0));
