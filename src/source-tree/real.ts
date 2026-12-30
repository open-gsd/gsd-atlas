/**
 * The real Source Tree: git and the file system, reached only through the injected CommandRunner
 * (FND-06). No process module is imported here; every git command is built by `gitSpec`, which switches
 * off every repo-controlled execution path (filter drivers, fsmonitor, hooks).
 *
 * A snapshot costs six git starts however large the tree is: enumerate filter drivers, four listings that run at
 * once (tracked files, untracked-not-ignored files with the built-in defaults left out, the tracked files the
 * tracked defaults remove, and untracked files without the defaults, which only counts what they removed) and ONE
 * batched `hash-object --stdin-paths` over what is left. A repository with a usable `.atlasignore` adds two more
 * listings that apply it (quick task 261021-re7; the trust-boundaries ADR and ADR 5 amendments of 2026-10-21). The
 * ignore check for single saved paths (`unignoredPaths`) costs two listings (four with a usable `.atlasignore`) and
 * hashes nothing. Everything git is told is a constant: the built-in patterns and three fixed option tokens.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { gitSpec, listFilterNames } from '../command-runner/index.ts';
import type { CommandResult, CommandRunner, CommandSpec, RunContext } from '../command-runner/index.ts';
import { diagnostic, isInside } from '../facts/index.ts';
import type { Diagnostic } from '../facts/index.ts';
import { exclusionNotes, vetAtlasignore } from './atlasignore.ts';
import type { ListedPath } from './atlasignore.ts';
import { ATLASIGNORE_FILE, defaultPatterns } from './default-excludes.ts';
import { SOURCE_TREE_CODES, SourceTreeError } from './types.ts';
import { assertReadArguments, assertRepoRelative, assertRevision, batchPathReason, isObjectId, unhashableReason } from './validate.ts';
import { pickRootCommit } from './identity.ts';
import { listConfinedDirectory } from './list-directory.ts';
import { DEFAULT_READ_TEXT_BYTES, readConfinedText } from './read-text.ts';
import { createTimelineStore, timelineOf } from './timeline.ts';
import type { TimelineStore } from './timeline.ts';
import { walkCommits } from './walk.ts';
import { filterSourceSet, SOURCE_PEEK_BYTES } from './source-set.ts';
import type { PathAttributes, PeekResult } from './source-set.ts';
import type {
  HashPathsResult,
  HooksPath,
  ListTreeResult,
  ReadManyResult,
  ReadTextResult,
  SnapshotResult,
  SourceSetOptions,
  SourceSetResult,
  SourceTree,
  SourceTreeIdentity,
  SourceTreeLook,
  StagedListing,
  Timeline,
  TimelineQuestion,
  TreeEntry,
  WalkQuestion,
  WalkedCommit,
  WorktreeInfo,
} from './types.ts';
import type { WorktreeHashes } from './kept-hashes.ts';
import { parseWorktreeList } from './worktrees.ts';

export interface SourceTreeOptions {
  /** The only way this module starts anything. */
  readonly runner: CommandRunner;
  /** The tenant's repository directory; object reads and identity act here. */
  readonly repoDir: string;
  /** Extra environment for every git spec (a test's config isolation). */
  readonly envOverlay?: Readonly<Record<string, string>>;
}

/** Listing and hashing output is bounded by memory, not by the runner's 16 MiB default. */
const BIG_OUTPUT_BYTES = 512 * 1024 * 1024;
/** How many paths are lstat-ed at once. */
const LSTAT_BATCH = 256;
/** Timeout of every git spec built here. Value: `git.timeoutMs` in 02-CONSTANTS.md (Status: Approved 2026-10-16). */
const GIT_TIMEOUT_MS = 60000;
/** Timeout of the one batched `hash-object`. Value: `git.hashBatchTimeoutMs` in 02-CONSTANTS.md (Approved 2026-10-16). */
const GIT_HASH_BATCH_TIMEOUT_MS = 120000;
/**
 * Output cap of `cat-file --batch-check` per input line is the larger of a found record and the echoed spec plus
 * ` missing`/` ambiguous` and a line feed. Derived from the request (`source.batchCheckLineBytes`, 02-CONSTANTS.md,
 * Addendum 2026-10-17, Approved): a found record is at most 94 bytes; the absent form is the spec plus 12.
 */
const CHECK_FOUND_LINE_BYTES = 94;
const CHECK_ABSENT_SUFFIX_BYTES = 12;
/** Per-record allowance of the object batch beyond the body (`source.batchRecordAllowanceBytes`, 02-CONSTANTS.md, Approved 2026-10-17). */
const BATCH_RECORD_ALLOWANCE_BYTES = 128;
/** `O_NOFOLLOW` where the platform has it (Windows has none; lstat is the guard there). */
const O_NOFOLLOW: number = (fs.constants as Partial<Record<string, number>>)['O_NOFOLLOW'] ?? 0;

const decoder = new TextDecoder();

const compareCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The git option that makes it read the repository's `.atlasignore` files; one exact token, never built from repository text. */
const ATLASIGNORE_FLAG = `--exclude-per-directory=${ATLASIGNORE_FILE}`;

/** The built-in patterns as repeated `--exclude <pattern>` pairs: constants of this program, in two scopes. */
const excludeArgs = (patterns: readonly string[]): string[] => patterns.flatMap((pattern) => ['--exclude', pattern]);
const ALL_EXCLUDES: readonly string[] = excludeArgs(defaultPatterns('all'));
const TRACKED_EXCLUDES: readonly string[] = excludeArgs(defaultPatterns('tracked'));

/** The entries of NUL-separated `ls-files -z` output. */
const entriesOf = (text: string): string[] => text.split('\0').filter((entry) => entry !== '');

/** A cheap prefilter for the vetting: only a path that mentions the file name can be (or sit below) a `.atlasignore`. */
const mentionsAtlasignore = (rel: string): boolean => rel.includes(ATLASIGNORE_FILE);

/**
 * The git directory of `worktree` itself, read from the file system without starting git: its `.git` directory, or the
 * one a `.git` file names (a linked worktree, a submodule). Null when `worktree` is not the root of a worktree.
 */
function ownGitDir(worktree: string): string | null {
  const dotGit = path.join(worktree, '.git');
  try {
    if (fs.statSync(dotGit).isDirectory()) return fs.realpathSync.native(dotGit);
    const named = /^gitdir: ([^\r\n]+)\r?\n?$/.exec(fs.readFileSync(dotGit, 'utf8'))?.[1];
    return named === undefined ? null : fs.realpathSync.native(path.resolve(worktree, named));
  } catch {
    return null;
  }
}

/**
 * The real path of an index file the caller was given, only when it is a regular file of the worktree's own git
 * directory (T-05-07). The other worktrees' and the submodules' directories sit below that one and are not its own.
 */
function confinedIndexFile(worktree: string, indexFile: string): string {
  const refuse = (why: string): SourceTreeError => new SourceTreeError('invalid_argument', `the index file ${why}`);
  if (indexFile === '' || indexFile.includes('\0') || indexFile.split(/[\\/]/).includes('..')) throw refuse('must be a path with no NUL and no .. segment');
  const gitDir = ownGitDir(worktree);
  if (gitDir === null) throw refuse('cannot be checked: the directory is not the root of a worktree');
  let real: string;
  try {
    real = fs.realpathSync.native(path.resolve(worktree, indexFile));
    if (!fs.statSync(real).isFile()) throw refuse('is not a regular file');
  } catch (error) {
    if (error instanceof SourceTreeError) throw error;
    throw refuse('does not exist');
  }
  const first = path.relative(gitDir, real).split(path.sep)[0];
  if (!isInside(gitDir, real) || first === 'worktrees' || first === 'modules') throw refuse('is not in the git directory of this worktree');
  return real;
}

/** `target` with links followed as far as it exists, so two spellings of one directory compare equal. */
function canonicalPath(target: string): string {
  try {
    return fs.realpathSync.native(target);
  } catch {
    const parent = path.dirname(target);
    return parent === target ? target : path.join(canonicalPath(parent), path.basename(target));
  }
}

/** Parses `ls-files -s -z --cached`: `<mode> <id> <stage>\t<path>` per NUL-separated record, stage 0 unless unmerged. */
function parseStaged(output: string): StagedListing {
  const staged: Array<readonly [string, string]> = [];
  const conflicted = new Set<string>();
  const diagnostics: Diagnostic[] = [];
  for (const record of entriesOf(output)) {
    const match = /^([0-7]{6}) ([0-9a-f]{40}|[0-9a-f]{64}) ([0-3])\t(.+)$/s.exec(record);
    // A record that cannot be read would leave a staged file unjudged, so it fails the listing.
    if (match === null) throw new SourceTreeError('git_failed', 'git ls-files -s output is malformed');
    const [, mode, oid, stage, rel] = match as unknown as [string, string, string, string, string];
    if (stage !== '0') conflicted.add(rel);
    else if (mode === '120000') diagnostics.push(diagnostic(SOURCE_TREE_CODES.symlinkSkipped, 'info', 'a symbolic link is never followed', rel));
    else if (mode === '160000') diagnostics.push(diagnostic(SOURCE_TREE_CODES.gitlinkSkipped, 'info', 'a submodule entry is not read as a file', rel));
    else staged.push([rel, oid]);
  }
  staged.sort(([a], [b]) => compareCodeUnits(a, b));
  diagnostics.sort((a, b) => compareCodeUnits(a.subject ?? '', b.subject ?? ''));
  return { entries: new Map(staged), conflicted: [...conflicted].sort(compareCodeUnits), diagnostics };
}

/** What the two listings that apply a vetted `.atlasignore` found. */
interface SecondStage {
  /** Untracked (or, for the verdict listing, tracked and untracked) paths git lists with the file applied. */
  readonly listed: ReadonlySet<string>;
  /** Tracked paths that the file (or a tracked default) removes. */
  readonly droppedTracked: ReadonlySet<string>;
}

/**
 * A file changed this shortly before it was read is not kept: a second change within one step of the file system's clock
 * would leave it stamped the same. The coarsest step of a file system in use is two seconds.
 */
const RACY_MS = 3_000;
/** A look that keeps hashes asks git for them in batches of at most this many files and bytes, and keeps each. */
const HASH_BATCH_FILES = 500;
const HASH_BATCH_BYTES = 8 * 1024 * 1024;
/** The least time a batch of a look is given. git alone needs part of it to start, and more on a machine that is busy. */
const SLOW_SHARE_MS = 250;
/** `git var -l` prints who would commit and when, which changes from call to call; a fixed name spares a host lookup. */
const NOBODY: Readonly<Record<string, string>> = {
  GIT_AUTHOR_NAME: 'atlas',
  GIT_AUTHOR_EMAIL: 'atlas@example.invalid',
  GIT_COMMITTER_NAME: 'atlas',
  GIT_COMMITTER_EMAIL: 'atlas@example.invalid',
};
const WHO_AND_WHEN = /^GIT_(?:AUTHOR|COMMITTER)_IDENT=/;
const OUTSIDE_ATTRIBUTES = /^GIT_ATTR_(?:SYSTEM|GLOBAL)=(.+)$/;
const BRANCH_OR_REMOTE = /^(?:branch|remote)\./;
/** Every attribute by which git converts a file before it hashes it; the answer of a macro such as `binary` shows here. */
const CONVERSION_ATTRIBUTES = ['crlf', 'eol', 'filter', 'ident', 'text', 'working-tree-encoding'] as const;
const LINGUIST_ATTRIBUTES = ['linguist-generated', 'linguist-vendored'] as const;

/** What the kept hashes of a worktree hold under, for one look. */
interface Basis {
  readonly digest: string;
  /**
   * Whether the digest holds the stamps of the system's and the user's attribute files. It does with git 2.42 and newer,
   * the first whose `var -l` names them (`GIT_ATTR_SYSTEM`, `GIT_ATTR_GLOBAL`). With an older git each kept hash is held
   * under what `check-attr` says of its path instead.
   */
  readonly outsideStamped: boolean;
}

/** `untold`: git could not be asked what a hash depends on. Null: what it said does not allow keeping. */
type Told<T> = T | 'untold' | null;

/** The kept hashes of one worktree, and whether the attribute files outside it are part of what they hold under. */
type Memory = Told<{ readonly hashes: WorktreeHashes; readonly outsideStamped: boolean }>;

/** The attribute side of the key of one kept hash. */
type AttributeKey = (rel: string) => { readonly text: string; readonly unsure: boolean };

/** The step exFAT counts its times in; FAT's step of two seconds is a multiple of it. */
const COPIED_TIME_STEP_NS = 10_000_000n;

/** What the file system told of one file, and whether it cannot be relied on to show a later change. */
interface Stamp {
  readonly text: string;
  readonly size: number;
  readonly unsure: boolean;
}

/**
 * Every change of a file's content moves its change time, which no program can set back; a new file has a new inode.
 * Not so on FAT and exFAT, where the change time is a copy of the modification time, which a program can set back: a
 * stamp with equal times that are whole steps of those clocks says nothing and is unsure, as is one of a file changed
 * just now. Equal times that are not whole, as of a new file on APFS or ext4, are sure.
 */
export function stampOf(st: fs.BigIntStats, readAt: number): Stamp {
  const changedNow = st.ctimeNs >= BigInt(Math.floor(readAt - RACY_MS)) * 1_000_000n;
  const copied = st.ctimeNs === st.mtimeNs && st.ctimeNs % COPIED_TIME_STEP_NS === 0n;
  return {
    text: `${String(st.size)} ${String(st.mtimeNs)} ${String(st.ctimeNs)} ${String(st.ino)} ${String(st.dev)}`,
    size: Number(st.size),
    unsure: changedNow || copied,
  };
}

/** The stamp of the file at `target`, or the empty one when there is none. */
function stampAt(target: string, readAt: number, stat: typeof fs.statSync | typeof fs.lstatSync): { readonly text: string; readonly unsure: boolean } {
  try {
    return stampOf(stat(target, { bigint: true }) as fs.BigIntStats, readAt);
  } catch {
    return { text: '', unsure: false };
  }
}

/** The stamps of the `.gitattributes` of every directory above a path: what changes them voids only what is below. */
function attributeStamps(worktree: string, readAt: number): AttributeKey {
  const known = new Map<string, { readonly text: string; readonly unsure: boolean }>();
  const of = (dir: string): { readonly text: string; readonly unsure: boolean } => {
    let found = known.get(dir);
    if (found === undefined) {
      const above = dir === '' ? { text: '', unsure: false } : of(dir.slice(0, Math.max(dir.lastIndexOf('/'), 0)));
      const own = stampAt(path.join(worktree, dir, '.gitattributes'), readAt, fs.lstatSync);
      found = own.text === '' ? above : { text: `${above.text}${dir}:${own.text};`, unsure: above.unsure || own.unsure };
      known.set(dir, found);
    }
    return found;
  };
  return (rel) => of(rel.slice(0, Math.max(rel.lastIndexOf('/'), 0)));
}

/** `due` in its order, in batches of at most {@link HASH_BATCH_FILES} files and {@link HASH_BATCH_BYTES} bytes. */
function batchesOf(due: readonly string[], sizeOf: (rel: string) => number): string[][] {
  const batches: string[][] = [];
  let bytes = 0;
  for (const rel of due) {
    bytes += sizeOf(rel);
    let batch = batches.at(-1);
    if (batch === undefined || batch.length >= HASH_BATCH_FILES || bytes > HASH_BATCH_BYTES) {
      batches.push((batch = []));
      bytes = sizeOf(rel);
    }
    batch.push(rel);
  }
  return batches;
}

/** The directory a linked worktree shares with the others; its own git directory otherwise. */
function commonGitDir(gitDir: string): string {
  try {
    return path.resolve(gitDir, fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim());
  } catch {
    return gitDir;
  }
}

export function createSourceTree(options: SourceTreeOptions): SourceTree {
  return treeFor(options, createTimelineStore());
}

/**
 * The tree of `options`; with `look`, the view of it that {@link SourceTree.during} gives. `timelines` holds the history
 * answers of the tree and of every view of it.
 */
function treeFor(options: SourceTreeOptions, timelines: TimelineStore, look?: SourceTreeLook): SourceTree {
  const { runner, repoDir } = options;
  const env = options.envOverlay;
  const ctx: RunContext = { repo: repoDir, ...(look === undefined ? {} : { signal: look.signal }) };

  const spec = (sub: readonly string[], worktree: string, extra: Partial<Parameters<typeof gitSpec>[1]> = {}): CommandSpec =>
    gitSpec(sub, { worktree, ...(env === undefined ? {} : { env }), ...extra });

  /** Rejects once the look is over: what it would still do is of no use to anybody. */
  function inTime(): void {
    if (look?.signal.aborted === true) throw new SourceTreeError('git_failed', 'the look at the working tree is over');
  }

  /** One git run. A run that the look's end stopped, or did not let start, is never read as an answer of git. */
  async function run(s: CommandSpec): Promise<CommandResult> {
    const result = await runner.run(s, ctx);
    if (result.stopped === true) inTime();
    return result;
  }

  /** Every configured filter driver, so that a hash call can switch each of them off. */
  async function filtersOf(worktree: string): Promise<readonly string[]> {
    inTime();
    try {
      return await listFilterNames(runner, worktree, ctx, env, GIT_TIMEOUT_MS);
    } catch (error) {
      inTime();
      throw error;
    }
  }

  async function gitText(s: CommandSpec, label: string): Promise<string> {
    return said(await run(s), label);
  }

  /** What one run printed; `git_failed` where it did not end well. */
  function said(result: CommandResult, label: string, unreadable?: typeof SOURCE_TREE_CODES.indexUnreadable): string {
    if (!result.ok) {
      const why = result.denied?.message ?? result.spawnError?.message ?? decoder.decode(result.stderr).trim();
      throw new SourceTreeError('git_failed', `git ${label} failed: ${why || `exit ${String(result.exitCode)}`}`, unreadable);
    }
    return decoder.decode(result.stdout);
  }

  /** One `git ls-files -z <args>` run: no pathspec, nothing on stdin, a bounded timeout. Returns its NUL-separated output. */
  const listing = async (worktree: string, args: readonly string[], label: string): Promise<string> => {
    const result = await run(spec(['ls-files', '-z', ...args], worktree, { maxStdoutBytes: BIG_OUTPUT_BYTES, timeoutMs: GIT_TIMEOUT_MS }));
    // 128 is git refusing. It has read the config by now, so what it cannot read is the index.
    return said(result, label, result.exitCode === 128 ? SOURCE_TREE_CODES.indexUnreadable : undefined);
  };

  /** The tracked paths the tracked defaults remove. No run at all when no default applies to tracked files. */
  const droppedByTrackedDefaults = (worktree: string): Promise<string> =>
    TRACKED_EXCLUDES.length === 0 ? Promise.resolve('') : listing(worktree, ['--cached', '--ignored', ...TRACKED_EXCLUDES], 'ls-files --ignored');

  /** Asked once for each worktree of one look. */
  const bases = new Map<string, Promise<Told<Basis>>>();

  /**
   * The lines of `git var -l` without the `branch.*` and `remote.*` settings, which cannot change a hash and which a
   * `push -u` or `checkout --track` writes. That listing gives a value with a line break as several lines, any of which
   * can look like a setting, so lines are only left out when there are as many setting lines as there are setting names,
   * that is, when no value has a line break. Otherwise every line stays.
   */
  function hashSettings(lines: readonly string[], names: string): readonly string[] {
    const settings = lines.filter((line) => !line.startsWith('GIT_'));
    if (settings.length !== names.split('\n').length - 1) return lines;
    return lines.filter((line) => !BRANCH_OR_REMOTE.test(line));
  }

  /**
   * What the hash of a file depends on besides the file and the `.gitattributes` above it: git's configuration,
   * included files and all, and the attribute files outside the worktree. Without them nothing is kept: attributes read
   * from a tree are not in any file, and a file among them whose stamp is unsure could change again unseen. A git older
   * than 2.42 does not say where the system's and the user's files are; see {@link Basis.outsideStamped}.
   */
  async function basisOf(worktree: string, readAt: number): Promise<Told<Basis>> {
    const gitDir = ownGitDir(worktree);
    if (gitDir === null || (env?.['GIT_ATTR_SOURCE'] ?? process.env['GIT_ATTR_SOURCE']) !== undefined) return null;
    let listed: string;
    let names: string;
    try {
      [listed, names] = await Promise.all([
        gitText(spec(['var', '-l'], worktree, { env: { ...env, ...NOBODY }, timeoutMs: GIT_TIMEOUT_MS }), 'var -l'),
        gitText(spec(['config', '--name-only', '--get-regexp', '.'], worktree, { timeoutMs: GIT_TIMEOUT_MS }), 'config --name-only'),
      ]);
    } catch (error) {
      inTime();
      if (error instanceof SourceTreeError) return 'untold';
      throw error;
    }
    // The last line break ends the listing; it is not a line of its own.
    const lines = listed.replace(/\n$/, '').split('\n').filter((line) => !WHO_AND_WHEN.test(line));
    const outside = lines.flatMap((line) => OUTSIDE_ATTRIBUTES.exec(line)?.[1] ?? []);
    if (lines.some((line) => line.startsWith('attr.tree='))) return null;
    const files = [...outside, path.join(gitDir, 'info', 'attributes'), path.join(commonGitDir(gitDir), 'info', 'attributes')];
    const stamps = files.map((file) => stampAt(path.resolve(worktree, file), readAt, fs.statSync));
    if (stamps.some((stamp) => stamp.unsure)) return null;
    const outsideStamped = outside.length > 0;
    // A digest: the configuration can hold credentials, and nothing here needs to read it again.
    const digest = createHash('sha256')
      .update(JSON.stringify([gitDir, outsideStamped, hashSettings(lines, names), stamps.map((stamp) => stamp.text)]))
      .digest('hex');
    return { digest, outsideStamped };
  }

  /** The kept hashes of `worktree` for this look, or null when this look keeps none. */
  async function memoryOf(worktree: string, readAt: number): Promise<Memory> {
    const kept = look?.kept;
    if (kept === undefined) return null;
    let asked = bases.get(worktree);
    if (asked === undefined) {
      asked = basisOf(worktree, readAt);
      bases.set(worktree, asked);
    }
    const basis = await asked;
    if (basis === null || basis === 'untold') return basis;
    return { hashes: kept.of(path.resolve(worktree), basis.digest), outsideStamped: basis.outsideStamped };
  }

  /**
   * The second stage: the two listings that apply a vetted `.atlasignore` (git reads the per-directory files itself, and
   * `--exclude-standard` cannot be given beside the flag, so `.gitignore` is applied by the first stage and the two
   * answers are intersected by the caller). `null` when git failed or timed out: the caller keeps the first stage's
   * answer and reports the file as not used.
   */
  async function applyAtlasignore(worktree: string, listed: readonly string[]): Promise<SecondStage | null> {
    try {
      const [others, dropped] = await Promise.all([
        listing(worktree, [...listed, ATLASIGNORE_FLAG, ...ALL_EXCLUDES], 'ls-files (.atlasignore)'),
        listing(worktree, ['--cached', '--ignored', ATLASIGNORE_FLAG, ...TRACKED_EXCLUDES], 'ls-files --ignored (.atlasignore)'),
      ]);
      return { listed: new Set(entriesOf(others)), droppedTracked: new Set(entriesOf(dropped)) };
    } catch (error) {
      if (error instanceof SourceTreeError) return null;
      throw error;
    }
  }

  async function snapshot(worktree: string): Promise<SnapshotResult> {
    const diagnostics: Diagnostic[] = [];
    const skip = (code: string, severity: Diagnostic['severity'], message: string, subject: string | undefined): void => {
      diagnostics.push(diagnostic(code, severity, message, subject));
    };

    // Taken before anything of the tree is read, so that a change during the look counts as a fresh one.
    const readAt = look?.kept?.now() ?? 0;

    // 1. Every configured filter driver, so the hash call can neutralise each of them.
    const filterNames = await filtersOf(worktree);

    // 2. First stage, four listings at once: tracked entries ("<mode> <hash> <stage>\t<path>" separated by NUL; the index
    //    hash is not used, the working-tree content is what gets hashed, so an edited file is reported as edited),
    //    untracked files git does not ignore with the built-in defaults left out (a nested repository shows up as
    //    "dir/"), the tracked paths the tracked defaults remove, and untracked files without the defaults (only to count
    //    what the defaults removed).
    const [trackedText, untrackedText, droppedText, plainText, memory] = await Promise.all([
      listing(worktree, ['-s'], 'ls-files -s'),
      listing(worktree, ['--others', '--exclude-standard', ...ALL_EXCLUDES], 'ls-files --others'),
      droppedByTrackedDefaults(worktree),
      listing(worktree, ['--others', '--exclude-standard'], 'ls-files --others (counting)'),
      memoryOf(worktree, readAt),
    ]);
    let byDefaults = 0;
    let byAtlasignore = 0;
    const droppedByDefaults = new Set(entriesOf(droppedText));
    const tracked = new Set<string>();
    const named: ListedPath[] = [];
    for (const entry of trackedText.split('\0')) {
      if (entry === '') continue;
      const tab = entry.indexOf('\t');
      if (tab === -1) continue;
      const mode = entry.slice(0, entry.indexOf(' '));
      const rel = entry.slice(tab + 1);
      if (mentionsAtlasignore(rel)) named.push({ path: rel, mode });
      if (droppedByDefaults.has(rel)) {
        if (mode !== '160000') byDefaults += 1;
        continue;
      }
      if (mode === '160000') {
        skip(SOURCE_TREE_CODES.gitlinkSkipped, 'info', 'a submodule entry is not hashed as a file', rel);
        continue;
      }
      tracked.add(rel);
    }
    const untracked = entriesOf(untrackedText);
    const kept = new Set(untracked);
    byDefaults += entriesOf(plainText).filter((rel) => !rel.endsWith('/') && !kept.has(rel)).length;
    for (const rel of untracked) if (!rel.endsWith('/') && mentionsAtlasignore(rel)) named.push({ path: rel });

    // 3. Second stage, only when every listed `.atlasignore` passed the vetting (a repository-supplied file is untrusted).
    const verdict = await vetAtlasignore(worktree, named);
    let unusable = verdict === 'unusable';
    const second = verdict === 'usable' ? await applyAtlasignore(worktree, ['--others']) : null;
    if (verdict === 'usable' && second === null) unusable = true;

    // 4. What is left: git's own list less the tracked paths and the untracked paths the file removes.
    const candidates = new Set<string>();
    for (const rel of tracked) {
      if (second?.droppedTracked.has(rel) === true) byAtlasignore += 1;
      else candidates.add(rel);
    }
    for (const rel of untracked) {
      if (second !== null && !second.listed.has(rel)) {
        if (!rel.endsWith('/')) byAtlasignore += 1;
        continue;
      }
      if (rel.endsWith('/')) {
        skip(SOURCE_TREE_CODES.gitlinkSkipped, 'info', 'a nested repository is not hashed as a file', rel.slice(0, -1));
        continue;
      }
      candidates.add(rel);
    }

    // 5. Keep only what can be hashed safely: skip, with a diagnostic, instead of failing the batch.
    const seen = look?.kept === undefined ? undefined : new Map<string, Stamp>();
    const hashable = await vetPaths(worktree, [...candidates].sort(compareCodeUnits), diagnostics, seen && { readAt, stamps: seen });

    // 6. One batched hash over everything that is left; a look that keeps hashes asks only for what it does not have.
    const { files, slow, untold } = await hashAll(worktree, hashable, filterNames, memory, seen, readAt, diagnostics);
    const excluded = { byDefaults, byAtlasignore };
    diagnostics.push(...exclusionNotes(excluded, unusable));
    if (untold) {
      skip(SOURCE_TREE_CODES.hashesNotKept, 'info', 'git does not tell what the hash of a file depends on, so every file was hashed again', undefined);
    }
    return { files, diagnostics, excluded, ...(slow.length === 0 ? {} : { slowPaths: slow }) };
  }

  /**
   * The ignore oracle (plan 02-46, extended by quick task 261021-re7): two concurrent pathspec-free listings with nothing on
   * stdin, filtered here by exact string equality against the requested names. The first is git's own list (tracked, plus
   * untracked and not ignored) with the built-in defaults left out, the second the tracked paths the tracked defaults
   * remove. A usable `.atlasignore` adds two more that apply it, and a path is listed only if all the answers agree.
   * Nothing a watcher or a repository supplied reaches git, so no name can be read as an option, a pattern or a magic
   * pathspec. The cost is the listing of the tree once per call, without hashing a single file.
   */
  async function unignoredPaths(worktree: string, paths: readonly string[]): Promise<ReadonlySet<string>> {
    assertRepoRelative(paths);
    const asked = new Set(paths);
    if (asked.size === 0) return new Set();
    return new Set([...(await listPaths(worktree))].filter((file) => asked.has(file)));
  }

  async function listPaths(worktree: string): Promise<ReadonlySet<string>> {
    const [listedText, droppedText] = await Promise.all([
      listing(worktree, ['--cached', '--others', '--exclude-standard', ...ALL_EXCLUDES], 'ls-files --cached --others'),
      droppedByTrackedDefaults(worktree),
    ]);
    const listed = entriesOf(listedText);
    const dropped = new Set(entriesOf(droppedText));
    const verdict = await vetAtlasignore(worktree, listed.filter(mentionsAtlasignore).map((path) => ({ path })));
    const second = verdict === 'usable' ? await applyAtlasignore(worktree, ['--cached', '--others']) : null;
    const found = new Set<string>();
    for (const entry of listed) {
      if (dropped.has(entry)) continue;
      if (second !== null && (!second.listed.has(entry) || second.droppedTracked.has(entry))) continue;
      found.add(entry);
    }
    return found;
  }

  /**
   * Lstat-classifies sorted, unique candidate paths: the ones git can hash as regular files are returned, every
   * other one is reported into `diagnostics` with its code (snapshot and hashPaths share this, so they agree).
   */
  async function vetPaths(
    worktree: string,
    ordered: readonly string[],
    diagnostics: Diagnostic[],
    into?: { readonly readAt: number; readonly stamps: Map<string, Stamp> },
  ): Promise<string[]> {
    const skip = (code: string, severity: Diagnostic['severity'], message: string, subject: string): void => {
      diagnostics.push(diagnostic(code, severity, message, subject));
    };
    const hashable: string[] = [];
    for (let at = 0; at < ordered.length; at += LSTAT_BATCH) {
      inTime();
      const slice = ordered.slice(at, at + LSTAT_BATCH);
      const kinds = await Promise.all(
        slice.map(async (rel): Promise<'ok' | 'bad' | 'missing' | 'symlink' | 'dir' | 'special'> => {
          if (unhashableReason(rel) !== null) return 'bad';
          try {
            const st = await fs.promises.lstat(path.join(worktree, rel), { bigint: true });
            if (st.isSymbolicLink()) return 'symlink';
            if (st.isDirectory()) return 'dir';
            if (!st.isFile()) return 'special';
            into?.stamps.set(rel, stampOf(st, into.readAt));
            return 'ok';
          } catch {
            return 'missing';
          }
        }),
      );
      slice.forEach((rel, i) => {
        switch (kinds[i]) {
          case 'ok':
            hashable.push(rel);
            break;
          case 'bad':
            skip(SOURCE_TREE_CODES.unhashablePath, 'warning', unhashableReason(rel) ?? 'unhashable path', rel);
            break;
          case 'missing':
            skip(SOURCE_TREE_CODES.missingOnDisk, 'info', 'git lists this path but it is not on disk (deleted or sparse)', rel);
            break;
          case 'symlink':
            skip(SOURCE_TREE_CODES.symlinkSkipped, 'info', 'a symbolic link is never followed', rel);
            break;
          case 'dir':
            skip(SOURCE_TREE_CODES.gitlinkSkipped, 'info', 'a directory is not hashed as a file', rel);
            break;
          default:
            skip(SOURCE_TREE_CODES.unhashablePath, 'warning', 'not a regular file', rel);
        }
      });
    }
    return hashable;
  }

  /**
   * One `hash-object --stdin-paths` over vetted paths, one per line; ids come back in input order. With `timeMs`, a run
   * that does not finish in it is `late`, and the ids git had printed by then stand for the first paths.
   */
  async function hashRun(
    worktree: string,
    paths: readonly string[],
    filterNames: readonly string[],
    timeMs?: number,
  ): Promise<{ readonly ids: readonly string[]; readonly late: boolean }> {
    const asked = spec(['hash-object', '--stdin-paths'], worktree, {
      filterNames,
      stdin: paths.join('\n') + '\n',
      maxStdoutBytes: BIG_OUTPUT_BYTES,
      timeoutMs: timeMs ?? GIT_HASH_BATCH_TIMEOUT_MS,
    });
    const result = await run(asked);
    if (timeMs !== undefined && result.timedOut) {
      // git flushes each id into a pipe; what is after the last line break is empty or was cut off.
      const printed = decoder.decode(result.stdout).split('\n').slice(0, -1);
      const cut = printed.findIndex((line) => !isObjectId(line));
      return { ids: printed.slice(0, Math.min(paths.length, cut === -1 ? printed.length : cut)), late: true };
    }
    const ids = said(result, 'hash-object --stdin-paths').split('\n');
    if (ids[ids.length - 1] === '') ids.pop();
    if (ids.length !== paths.length || !ids.every(isObjectId)) {
      throw new SourceTreeError(SOURCE_TREE_CODES.hashOutputMismatch, `git hash-object returned ${ids.length} ids for ${paths.length} paths`);
    }
    return { ids, late: false };
  }

  /**
   * As `hashRun`, over those of `paths` that are still files. git fails the whole call for one that went away after it
   * was vetted: such a path is reported into `diagnostics` as `vetPaths` does, and the rest is asked once more. The ids
   * are those of the first paths of `asked`.
   */
  async function hashPresent(
    worktree: string,
    paths: readonly string[],
    filterNames: readonly string[],
    diagnostics: Diagnostic[],
    timeMs?: number,
  ): Promise<{ readonly asked: readonly string[]; readonly ids: readonly string[]; readonly late: boolean }> {
    try {
      return { asked: paths, ...(await hashRun(worktree, paths, filterNames, timeMs)) };
    } catch (error) {
      inTime();
      const still = await vetPaths(worktree, paths, diagnostics);
      // Nothing went away, so the failure has another cause.
      if (still.length === paths.length) throw error;
      if (still.length === 0) return { asked: still, ids: [], late: false };
      return { asked: still, ...(await hashRun(worktree, still, filterNames, timeMs)) };
    }
  }

  /** ONE run over every path, when there is one, and one more when a path went away under it. */
  async function hashBatch(
    worktree: string,
    hashable: readonly string[],
    filterNames: readonly string[],
    diagnostics: Diagnostic[],
  ): Promise<Map<string, string>> {
    if (hashable.length === 0) return new Map();
    const { asked, ids } = await hashPresent(worktree, hashable, filterNames, diagnostics);
    return new Map(asked.map((rel, i) => [rel, ids[i] as string]));
  }

  /**
   * The hashes of `hashable`: from the kept ones where this look may use them, else in one batch. `untold` says that the
   * look was to keep hashes and could not, because git does not tell what they depend on.
   */
  async function hashAll(
    worktree: string,
    hashable: readonly string[],
    filterNames: readonly string[],
    memory: Memory,
    seen: ReadonlyMap<string, Stamp> | undefined,
    readAt: number,
    diagnostics: Diagnostic[],
  ): Promise<{ readonly files: Map<string, string>; readonly slow: readonly string[]; readonly untold: boolean }> {
    let untold = memory === 'untold';
    if (memory !== null && memory !== 'untold' && seen !== undefined) {
      memory.hashes.prune(hashable);
      const attributes = await attributeKeys(worktree, hashable, memory.outsideStamped, readAt);
      if (attributes !== 'untold') {
        return { ...(await hashMissing(worktree, hashable, filterNames, memory.hashes, seen, attributes, diagnostics)), untold: false };
      }
      untold = true;
    }
    return { files: await hashBatch(worktree, hashable, filterNames, diagnostics), slow: [], untold };
  }

  /**
   * The attribute side of each path's key: the stamps of the `.gitattributes` above it, and where the attribute files
   * outside the worktree are not stamped, what `check-attr` says git converts the path by, which every one of them shows in.
   */
  async function attributeKeys(worktree: string, paths: readonly string[], outsideStamped: boolean, readAt: number): Promise<AttributeKey | 'untold'> {
    const stamped = attributeStamps(worktree, readAt);
    if (outsideStamped || paths.length === 0) return stamped;
    let fields: readonly string[];
    try {
      fields = await attributeFields(worktree, paths, CONVERSION_ATTRIBUTES);
    } catch (error) {
      inTime();
      if (error instanceof SourceTreeError) return 'untold';
      throw error;
    }
    const perPath = CONVERSION_ATTRIBUTES.length * 3;
    const said = new Map<string, string>();
    for (let at = 0; at < fields.length; at += perPath) {
      said.set(fields[at] as string, JSON.stringify(CONVERSION_ATTRIBUTES.map((_name, index) => fields[at + index * 3 + 2])));
    }
    return (rel) => {
      const above = stamped(rel);
      return { text: `${above.text}|${said.get(rel) ?? ''}`, unsure: above.unsure };
    };
  }

  /**
   * The hashes of `hashable`, worked out only where none is kept that still holds. What is left is asked of git in
   * batches, the small files first, and each batch that comes back is kept: a look that ends before it has them all
   * leaves the next one that much less to do.
   *
   * In a look with a time of its own each batch has its share of what is left. A batch of several that runs out is split
   * where git stopped: the files after that one first, then that one alone. A file that runs out of time alone is `slow`.
   */
  async function hashMissing(
    worktree: string,
    hashable: readonly string[],
    filterNames: readonly string[],
    hashes: WorktreeHashes,
    seen: ReadonlyMap<string, Stamp>,
    attributes: AttributeKey,
    diagnostics: Diagnostic[],
  ): Promise<{ readonly files: Map<string, string>; readonly slow: readonly string[] }> {
    const found = new Map<string, string>();
    const slow: string[] = [];
    const stamped = (rel: string): Stamp => seen.get(rel) as Stamp;
    const missing = (rel: string): boolean => {
      const hash = hashes.get(rel, stamped(rel).text, attributes(rel).text);
      if (hash === undefined) return true;
      found.set(rel, hash);
      return false;
    };
    const keep = (rel: string, hash: string): void => {
      found.set(rel, hash);
      const above = attributes(rel);
      if (!stamped(rel).unsure && !above.unsure) hashes.set(rel, stamped(rel).text, above.text, hash);
    };
    const due = hashable.filter(missing).sort((a, b) => stamped(a).size - stamped(b).size || compareCodeUnits(a, b));
    const queue = batchesOf(due, (rel) => stamped(rel).size);
    for (let batch = queue.shift(); batch !== undefined; batch = queue.shift()) {
      inTime();
      // Another look at the same tree may have worked some of these out meanwhile.
      const asked = batch.filter(missing);
      if (asked.length === 0) continue;
      const left = look?.timeLeft?.();
      // This batch and every one that waits has a share of the time, and one share is for the rest of the look.
      const share = left === undefined ? undefined : Math.max(Math.floor(left / (queue.length + 2)), SLOW_SHARE_MS);
      const run = await hashPresent(worktree, asked, filterNames, diagnostics, share);
      run.ids.forEach((hash, i) => keep(run.asked[i] as string, hash));
      const [stuck, ...rest] = run.asked.slice(run.ids.length);
      if (!run.late || stuck === undefined) continue;
      if (run.asked.length === 1) slow.push(stuck);
      else queue.unshift(...(rest.length === 0 ? [[stuck]] : [rest, [stuck]]));
    }
    const files = new Map(hashable.flatMap((rel) => (found.has(rel) ? [[rel, found.get(rel) as string] as const] : [])));
    return { files, slow: slow.sort(compareCodeUnits) };
  }

  async function hashPaths(worktree: string, paths: readonly string[]): Promise<HashPathsResult> {
    const diagnostics: Diagnostic[] = [];
    const readAt = look?.kept?.now() ?? 0;
    const seen = look?.kept === undefined ? undefined : new Map<string, Stamp>();
    const hashable = await vetPaths(worktree, [...new Set(paths)].sort(compareCodeUnits), diagnostics, seen && { readAt, stamps: seen });
    if (hashable.length === 0) return { files: new Map(), diagnostics };
    // Filter drivers are enumerated on every call, never cached, so a driver added since the last call is neutralised.
    const filterNames = await filtersOf(worktree);
    const { files, slow } = await hashAll(worktree, hashable, filterNames, await memoryOf(worktree, readAt), seen, readAt, diagnostics);
    return { files, diagnostics, ...(slow.length === 0 ? {} : { slowPaths: slow }) };
  }

  /**
   * One `git check-attr -z --stdin` run for every path. With `-z` the input is NUL-separated and the output is
   * `<path> NUL <attribute> NUL <value> NUL` per path and attribute, so no name can be misread. Gives those fields,
   * path by path in the order asked.
   */
  async function attributeFields(worktree: string, paths: readonly string[], attributes: readonly string[]): Promise<readonly string[]> {
    const out = await gitText(
      spec(['check-attr', '-z', '--stdin', ...attributes], worktree, {
        stdin: paths.map((p) => `${p}\0`).join(''),
        maxStdoutBytes: BIG_OUTPUT_BYTES,
        timeoutMs: GIT_TIMEOUT_MS,
      }),
      'check-attr',
    );
    const fields = out.split('\0');
    if (fields[fields.length - 1] === '') fields.pop();
    if (fields.length !== paths.length * attributes.length * 3) {
      throw new SourceTreeError('git_failed', `git check-attr returned ${String(fields.length / 3)} records for ${String(paths.length * attributes.length)} expected`);
    }
    return fields;
  }

  /** The linguist attributes: a value of `set` or `true` turns one on; `unset`, `unspecified`, `false` and anything else leave it off. */
  async function checkAttr(worktree: string, paths: readonly string[]): Promise<Map<string, PathAttributes>> {
    const fields = await attributeFields(worktree, paths, LINGUIST_ATTRIBUTES);
    const found = new Map<string, { generated: boolean; vendored: boolean }>();
    for (let at = 0; at < fields.length; at += 3) {
      const rel = fields[at] as string;
      const name = fields[at + 1];
      const on = fields[at + 2] === 'set' || fields[at + 2] === 'true';
      const entry = found.get(rel) ?? { generated: false, vendored: false };
      if (name === 'linguist-generated') entry.generated = on;
      else if (name === 'linguist-vendored') entry.vendored = on;
      found.set(rel, entry);
    }
    return found;
  }

  /**
   * Size and first 8 KB of one file. lstat refuses a link or a non-regular file up front, and the open adds
   * O_NOFOLLOW where the platform has it, so a file swapped for a link after the lstat is still never followed.
   */
  async function peek(worktree: string, rel: string): Promise<PeekResult> {
    const full = path.join(worktree, rel);
    try {
      const st = await fs.promises.lstat(full);
      if (st.isSymbolicLink()) return { kind: 'symlink' };
      if (st.isDirectory()) return { kind: 'dir' };
      if (!st.isFile()) return { kind: 'special' };
    } catch {
      return { kind: 'missing' };
    }
    let handle: fs.promises.FileHandle;
    try {
      handle = await fs.promises.open(full, fs.constants.O_RDONLY | O_NOFOLLOW);
    } catch (error) {
      return { kind: (error as NodeJS.ErrnoException).code === 'ELOOP' ? 'symlink' : 'missing' };
    }
    try {
      const st = await handle.stat();
      if (!st.isFile()) return { kind: 'special' };
      const buffer = Buffer.alloc(Math.min(SOURCE_PEEK_BYTES, st.size));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      return { kind: 'ok', size: st.size, head: buffer.subarray(0, bytesRead) };
    } catch {
      return { kind: 'missing' };
    } finally {
      await handle.close();
    }
  }

  /** One `check-attr` run for the paths `hashPaths` would hash (same vetting), none when nothing is left. */
  async function pathAttributes(worktree: string, paths: readonly string[]): Promise<ReadonlyMap<string, PathAttributes>> {
    const vetted = await vetPaths(worktree, [...new Set(paths)].sort(compareCodeUnits), []);
    if (vetted.length === 0) return new Map();
    return checkAttr(worktree, vetted);
  }

  function sourceSet(worktree: string, files: ReadonlyMap<string, string>, options: SourceSetOptions): Promise<SourceSetResult> {
    return filterSourceSet({
      files,
      options,
      checkAttr: (paths) => checkAttr(worktree, paths),
      peek: (rel) => peek(worktree, rel),
    });
  }

  /** Runs an object read where exit 1 (`-e`) or 128 (not found) are answers, not failures. */
  async function probe(s: CommandSpec, label: string): Promise<{ stdout: Uint8Array; found: boolean }> {
    const result = await run(s);
    if (result.denied !== undefined || result.spawnError !== undefined || result.timedOut || result.truncated) {
      const why = result.denied?.message ?? result.spawnError?.message ?? (result.timedOut ? 'timed out' : 'output exceeded its cap');
      throw new SourceTreeError('git_failed', `git ${label} failed: ${why}`);
    }
    return { stdout: result.stdout, found: result.exitCode === 0 };
  }

  async function hasObject(hash: string): Promise<boolean> {
    if (!isObjectId(hash)) return false;
    const { found } = await probe(spec(['cat-file', '-e', hash], repoDir, { timeoutMs: GIT_TIMEOUT_MS }), 'cat-file -e');
    return found;
  }

  async function hasObjects(hashes: readonly string[]): Promise<ReadonlySet<string>> {
    // Only full ids go in (the batch reads any object spec), and each answer is matched to its request by position.
    const asked = [...new Set(hashes)].filter(isObjectId);
    if (asked.length === 0) return new Set();
    const { stdout, found } = await probe(
      spec(['cat-file', '--batch-check'], repoDir, { stdin: `${asked.join('\n')}\n`, maxStdoutBytes: asked.length * CHECK_FOUND_LINE_BYTES, timeoutMs: GIT_TIMEOUT_MS }),
      'cat-file --batch-check',
    );
    if (!found) return new Set();
    const answers = parseBatchCheck(stdout, asked.length);
    return new Set(asked.filter((_hash, at) => answers[at]?.kind === 'found'));
  }

  async function read(commit: string, relPath: string, readOptions?: { readonly maxBytes?: number }): Promise<Uint8Array | null> {
    assertReadArguments(commit, relPath);
    const cap = readOptions?.maxBytes ?? DEFAULT_READ_TEXT_BYTES;
    if (!Number.isSafeInteger(cap) || cap < 0) {
      throw new SourceTreeError('invalid_argument', `maxBytes must be a non-negative integer, got ${String(cap)}`);
    }
    // The runner stops git one byte past the cap, so an oversize blob is never buffered whole.
    const result = await run(
      spec(['cat-file', 'blob', `${commit}:${relPath}`], repoDir, { maxStdoutBytes: cap + 1, timeoutMs: GIT_TIMEOUT_MS }),
    );
    if (result.denied !== undefined || result.spawnError !== undefined || result.timedOut) {
      const why = result.denied?.message ?? result.spawnError?.message ?? 'timed out';
      throw new SourceTreeError('git_failed', `git cat-file blob failed: ${why}`);
    }
    if (result.stdout.length > cap) {
      throw new SourceTreeError(SOURCE_TREE_CODES.sourceTooLarge, `the blob is over the ${String(cap)}-byte read cap`);
    }
    if (result.truncated) throw new SourceTreeError('git_failed', 'git cat-file blob failed: output exceeded its cap');
    return result.exitCode === 0 ? result.stdout : null;
  }

  async function resolveCommit(rev: string): Promise<string | null> {
    assertRevision(rev);
    const { stdout, found } = await probe(
      spec(['rev-parse', '--verify', '--quiet', `${rev}^{commit}`], repoDir, { timeoutMs: GIT_TIMEOUT_MS }),
      'rev-parse --verify',
    );
    if (!found) return null;
    const id = decoder.decode(stdout).trim();
    return isObjectId(id) ? id : null;
  }

  async function mergeBase(a: string, b: string): Promise<string | null> {
    if (!isObjectId(a) || !isObjectId(b)) throw new SourceTreeError('invalid_argument', 'a merge base is asked of two full commit ids');
    const result = await run(spec(['merge-base', a, b], repoDir, { timeoutMs: GIT_TIMEOUT_MS }));
    const answer = decoder.decode(result.stdout).trim();
    // Exit 1 with nothing printed is git's "no common commit".
    if (result.exitCode === 1 && answer === '' && result.denied === undefined && !result.timedOut) return null;
    if (!result.ok || !isObjectId(answer)) {
      const why = result.denied?.message ?? result.spawnError?.message ?? (decoder.decode(result.stderr).trim() || `exit ${String(result.exitCode)}`);
      throw new SourceTreeError('git_failed', `git merge-base failed: ${why}`);
    }
    return answer;
  }

  async function listTree(commit: string): Promise<ListTreeResult> {
    assertReadArguments(commit, 'x');
    const result = await run(
      spec(['ls-tree', '-r', '-z', '--full-tree', commit], repoDir, { maxStdoutBytes: BIG_OUTPUT_BYTES, timeoutMs: GIT_TIMEOUT_MS }),
    );
    if (result.denied !== undefined || result.spawnError !== undefined || result.timedOut || result.truncated) {
      const why = result.denied?.message ?? result.spawnError?.message ?? 'timed out or output exceeded its cap';
      throw new SourceTreeError('git_failed', `git ls-tree failed: ${why}`);
    }
    if (!result.ok) {
      // 128: the commit (or a tree it needs) is not in this object database; nothing was fetched.
      throw new SourceTreeError(SOURCE_TREE_CODES.commitNotFound, `commit ${commit.slice(0, 64)} is not available in this repository`);
    }
    const entries: TreeEntry[] = [];
    const diagnostics: Diagnostic[] = [];
    for (const record of decoder.decode(result.stdout).split('\0')) {
      if (record === '') continue;
      const tab = record.indexOf('\t');
      if (tab === -1) continue;
      const [mode, type, oid] = record.slice(0, tab).split(' ');
      const rel = record.slice(tab + 1);
      if (mode === undefined || type === undefined || oid === undefined) continue;
      if (mode === '120000') {
        diagnostics.push(diagnostic(SOURCE_TREE_CODES.symlinkSkipped, 'info', 'a symbolic link is never followed', rel));
      } else if (mode === '160000' || type === 'commit') {
        diagnostics.push(diagnostic(SOURCE_TREE_CODES.gitlinkSkipped, 'info', 'a submodule entry is not read as a file', rel));
      } else if (type === 'blob') {
        entries.push({ path: rel, mode, type, oid });
      }
    }
    entries.sort((a, b) => compareCodeUnits(a.path, b.path));
    diagnostics.sort((a, b) => compareCodeUnits(a.subject ?? '', b.subject ?? ''));
    return { entries, diagnostics };
  }

  async function readMany(
    commit: string,
    paths: readonly string[],
    readOptions?: { readonly maxBlobBytes?: number },
  ): Promise<ReadManyResult> {
    assertReadArguments(commit, 'x');
    const cap = readOptions?.maxBlobBytes ?? DEFAULT_READ_TEXT_BYTES;
    const blobs = new Map<string, Uint8Array | null>();
    const diagnostics: Diagnostic[] = [];
    const asked: string[] = [];
    for (const rel of new Set(paths)) {
      const reason = batchPathReason(rel);
      if (reason !== null) {
        blobs.set(rel, null);
        diagnostics.push(diagnostic(SOURCE_TREE_CODES.unhashablePath, 'warning', reason, rel));
      } else {
        asked.push(rel);
      }
    }
    if (asked.length === 0) return { blobs, diagnostics };

    // The first line proves the commit exists (an unknown commit would otherwise look like "every path missing") and
    // names the commit id the second step reads from: not the caller's spelling of it, so a ref that moves between the
    // two runs cannot make the second answer differ from the sizes the cap was computed from.
    await readSized(asked, (rel, pinned) => `${pinned ?? commit}:${rel}`, cap, { what: `commit ${commit.slice(0, 64)}`, head: `${commit}^{commit}` }, { blobs, diagnostics });
    return { blobs, diagnostics };
  }

  async function readBlobs(ids: readonly string[], readOptions?: { readonly maxBlobBytes?: number }): Promise<ReadManyResult> {
    // Every id is checked before git starts (T-05-08): the batch reads any object spec, so only a full id goes in.
    for (const id of ids) {
      if (!isObjectId(id)) throw new SourceTreeError('invalid_argument', 'a blob id must be 40 or 64 lowercase hex characters');
    }
    const blobs = new Map<string, Uint8Array | null>();
    const diagnostics: Diagnostic[] = [];
    const asked = [...new Set(ids)];
    if (asked.length > 0) {
      await readSized(asked, (id) => id, readOptions?.maxBlobBytes ?? DEFAULT_READ_TEXT_BYTES, { what: 'the requested blobs' }, { blobs, diagnostics });
    }
    return { blobs, diagnostics };
  }

  /**
   * The two-step read `readMany` and `readBlobs` share: one `cat-file --batch-check` for the sizes, then one
   * `cat-file --batch` for the blobs at or under `cap` alone, with an output cap that follows those sizes (T-05-09).
   * `objectOf` is the object spec of a key. A `head` is an object that must exist: it is asked first, and its id is
   * what `objectOf` is given in the second step.
   */
  async function readSized(
    keys: readonly string[],
    objectOf: (key: string, pinned?: string) => string,
    cap: number,
    source: { readonly what: string; readonly head?: string },
    into: { readonly blobs: Map<string, Uint8Array | null>; readonly diagnostics: Diagnostic[] },
  ): Promise<void> {
    const gone = (): SourceTreeError => new SourceTreeError(SOURCE_TREE_CODES.commitNotFound, `${source.what} is not available in this repository`);
    const heads = source.head === undefined ? 0 : 1;

    // Step 1, sizes only: one short line per input.
    const lines = [...(source.head === undefined ? [] : [source.head]), ...keys.map((key) => objectOf(key))];
    const checkCap = lines.reduce((sum, line) => sum + Math.max(CHECK_FOUND_LINE_BYTES, Buffer.byteLength(line) + CHECK_ABSENT_SUFFIX_BYTES), 0);
    const checked = await runObjectBatch(
      spec(['cat-file', '--batch-check'], repoDir, { stdin: `${lines.join('\n')}\n`, maxStdoutBytes: checkCap, timeoutMs: GIT_TIMEOUT_MS }),
      'cat-file --batch-check',
      source.what,
    );
    const sizes = parseBatchCheck(checked, lines.length);
    let pinned: string | undefined;
    let pinnedBytes = 0;
    if (heads === 1) {
      const head = sizes[0];
      if (head?.kind !== 'found') throw gone();
      pinned = head.oid;
      pinnedBytes = head.size;
    }

    // Step 2, bytes: only the blobs at or under the cap, with an output cap that follows their sizes.
    const selected: string[] = [];
    let selectedBytes = 0;
    keys.forEach((key, i) => {
      const size = sizes[heads + i];
      if (size?.kind === 'found' && size.type === 'blob' && size.size <= cap) {
        selected.push(key);
        selectedBytes += size.size;
      }
    });
    const bytesOf = new Map<string, Uint8Array>();
    if (selected.length > 0) {
      const batchLines = [...(pinned === undefined ? [] : [pinned]), ...selected.map((key) => objectOf(key, pinned))];
      const batchCap = pinnedBytes + selectedBytes + BATCH_RECORD_ALLOWANCE_BYTES * batchLines.length;
      const out = await runObjectBatch(
        spec(['cat-file', '--batch'], repoDir, { stdin: `${batchLines.join('\n')}\n`, maxStdoutBytes: batchCap, timeoutMs: GIT_HASH_BATCH_TIMEOUT_MS }),
        'cat-file --batch',
        source.what,
      );
      const records = parseObjectBatch(out, batchLines.length);
      if (heads === 1 && records[0]?.kind !== 'found') throw gone();
      selected.forEach((key, i) => {
        const record = records[heads + i];
        if (record?.kind !== 'found' || record.type !== 'blob') {
          throw new SourceTreeError('git_failed', 'git cat-file --batch output is malformed: a blob changed between the size check and the read');
        }
        bytesOf.set(key, record.bytes());
      });
    }
    keys.forEach((key, i) => {
      const size = sizes[heads + i];
      const bytes = bytesOf.get(key);
      into.blobs.set(key, bytes ?? null);
      if (bytes === undefined && size?.kind === 'found' && size.type === 'blob') {
        into.diagnostics.push(diagnostic(SOURCE_TREE_CODES.sourceTooLarge, 'info', `the blob is ${String(size.size)} bytes, over the ${String(cap)}-byte cap`, key));
      }
    });
  }

  async function listStaged(worktree: string, listOptions?: { readonly indexFile?: string }): Promise<StagedListing> {
    // Atlas sets GIT_INDEX_FILE itself, to a path it has checked: the runner drops an inherited one on purpose.
    const indexFile = listOptions?.indexFile === undefined ? undefined : confinedIndexFile(worktree, listOptions.indexFile);
    const output = await gitText(
      spec(['ls-files', '-s', '-z', '--cached'], worktree, {
        maxStdoutBytes: BIG_OUTPUT_BYTES,
        timeoutMs: GIT_TIMEOUT_MS,
        ...(indexFile === undefined ? {} : { env: { ...env, GIT_INDEX_FILE: indexFile } }),
      }),
      'ls-files -s --cached',
    );
    return parseStaged(output);
  }

  /** Runs one `cat-file` batch where exit 128 means "an object is not here" and anything else not ok is a failure. */
  async function runObjectBatch(s: CommandSpec, label: string, what: string): Promise<Uint8Array> {
    const result = await run(s);
    if (!result.ok && result.exitCode === 128 && result.denied === undefined && result.spawnError === undefined) {
      // git died on an object it could not read (a shallow or partial clone): nothing is fetched, so say so.
      throw new SourceTreeError(SOURCE_TREE_CODES.commitNotFound, `an object of ${what} is not available in this repository`);
    }
    if (!result.ok) {
      const why = result.denied?.message ?? result.spawnError?.message ?? (result.timedOut ? 'timed out' : result.truncated ? 'output exceeded its cap' : `exit ${String(result.exitCode)}`);
      throw new SourceTreeError('git_failed', `git ${label} failed: ${why}`);
    }
    return result.stdout;
  }

  async function identity(): Promise<SourceTreeIdentity> {
    // An unborn branch has no HEAD: rev-list fails with 128 and the repository has no root commit yet.
    const roots = await probe(spec(['rev-list', '--max-parents=0', 'HEAD'], repoDir, { timeoutMs: GIT_TIMEOUT_MS }), 'rev-list --max-parents=0');
    // Several roots print in no stable order; the smallest id is the identity (WR-06, see identity.ts).
    const rootCommit = roots.found ? pickRootCommit(decoder.decode(roots.stdout)) : null;
    const common = (
      await gitText(spec(['rev-parse', '--git-common-dir'], repoDir, { timeoutMs: GIT_TIMEOUT_MS }), 'rev-parse --git-common-dir')
    ).trim();
    const realCommon = fs.realpathSync.native(path.resolve(repoDir, common));
    const storeId = createHash('sha256').update(`${rootCommit ?? ''}\n${realCommon}`).digest('hex').slice(0, 16);
    return { rootCommit, storeId, commonDir: realCommon };
  }

  async function hooksPath(worktree: string): Promise<HooksPath | null> {
    const ask = async (sub: readonly string[]): Promise<string | null> => {
      const { stdout, found } = await probe(spec(sub, worktree, { timeoutMs: GIT_TIMEOUT_MS }), sub.join(' '));
      const line = decoder.decode(stdout).replace(/\r?\n$/, '');
      return found && line !== '' ? canonicalPath(path.resolve(worktree, line)) : null;
    };
    // `gitSpec` hands this one read to `gitHooksPathSpec`, the only spec without the `core.hooksPath` override.
    const dir = await ask(['rev-parse', '--git-path', 'hooks']);
    const common = await ask(['rev-parse', '--git-common-dir']);
    if (dir === null || common === null) return null;
    return { dir, configured: dir !== canonicalPath(path.join(common, 'hooks')) };
  }

  async function worktrees(): Promise<readonly WorktreeInfo[]> {
    let output: string;
    try {
      output = await gitText(
        spec(['worktree', 'list', '--porcelain', '-z'], repoDir, { maxStdoutBytes: BIG_OUTPUT_BYTES, timeoutMs: GIT_TIMEOUT_MS }),
        'worktree list --porcelain -z',
      );
    } catch (error) {
      if (error instanceof SourceTreeError && error.code === 'git_failed') {
        throw new SourceTreeError('git_failed', `${error.message} (listing worktrees needs git 2.36 or newer for the -z form)`);
      }
      throw error;
    }
    return parseWorktreeList(output).map((w) => {
      try {
        return { ...w, path: fs.realpathSync.native(w.path) };
      } catch {
        // The directory is gone (deleted checkout): keep the path git reports, and say so. Git prints a Windows path
        // with forward slashes (`C:/Users/x`); `normalize` gives it the separators `realpath` gives every other entry
        // (found by plan 02-26 on Windows CI: a caller that looks the entry up by its native path found nothing).
        return { ...w, path: path.normalize(w.path), prunable: true };
      }
    });
  }

  function readText(worktree: string, relPath: string, readOptions?: { readonly maxBytes?: number }): Promise<ReadTextResult> {
    return readConfinedText(worktree, relPath, readOptions?.maxBytes ?? DEFAULT_READ_TEXT_BYTES);
  }

  /** The history reads run under the signal of the question they share, which is not this look's. */
  function timeline(worktree: string, question: TimelineQuestion): Promise<Timeline> {
    return timelineOf(
      {
        runner,
        repo: repoDir,
        env,
        store: timelines,
        signal: look?.signal,
        entriesOf: (commit, signal) => treeFor(options, timelines, { signal }).listTree(commit),
        holds: (commit, signal) => treeFor(options, timelines, { signal }).hasObject(commit),
        bytesOf: async (commit, path, signal) => (await treeFor(options, timelines, { signal }).readMany(commit, [path])).blobs.get(path) ?? null,
        addsFile: async (commit, signal) => {
          for await (const one of treeFor(options, timelines, { signal }).walk(worktree, { commit, limit: 1 })) {
            return one.id === commit && one.files.some((file) => file.status === 'A');
          }
          return false;
        },
      },
      worktree,
      question,
    );
  }

  function walk(worktree: string, question: WalkQuestion): AsyncIterable<WalkedCommit> {
    return walkCommits({ runner, repo: repoDir, env, signal: look?.signal, holds: hasObject }, worktree, question);
  }

  return {
    during: (next) => treeFor(options, timelines, next),
    snapshot,
    hashPaths,
    unignoredPaths,
    listPaths,
    pathAttributes,
    sourceSet,
    worktrees,
    readText,
    listDirectory: listConfinedDirectory,
    hasObject,
    hasObjects,
    read,
    identity,
    resolveCommit,
    listTree,
    readMany,
    listStaged,
    readBlobs,
    mergeBase,
    hooksPath,
    timeline,
    walk,
  };
}

/** One answer of `cat-file --batch-check`: the object's id, type and size, or `missing`/`ambiguous`. */
type CheckRecord =
  | { readonly kind: 'found'; readonly oid: string; readonly type: string; readonly size: number }
  | { readonly kind: 'absent' };

/**
 * Parses the output of `git cat-file --batch-check` for exactly `expected` requests, one line each, in request
 * order. A found line is `<oid> <type> <size>`; an absent one is `<spec> missing` or `<spec> ambiguous`, where
 * the echoed spec is repository-chosen text, so only the suffix is looked at and the answer is matched to its
 * request by position, never by the echoed name. Anything else throws `git_failed`.
 */
function parseBatchCheck(out: Uint8Array, expected: number): CheckRecord[] {
  const lines = Buffer.from(out.buffer, out.byteOffset, out.byteLength).toString('utf8').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  const bad = (why: string): SourceTreeError => new SourceTreeError('git_failed', `git cat-file --batch-check output is malformed: ${why}`);
  if (lines.length !== expected) throw bad(`${String(lines.length)} answers for ${String(expected)} requests`);
  return lines.map((line): CheckRecord => {
    const match = /^([0-9a-f]{40}|[0-9a-f]{64}) ([a-z]+) ([0-9]+)$/.exec(line);
    if (match !== null) {
      const size = Number(match[3]);
      if (!Number.isSafeInteger(size)) throw bad('a size is not a safe integer');
      return { kind: 'found', oid: match[1] as string, type: match[2] as string, size };
    }
    if (line.endsWith(' missing') || line.endsWith(' ambiguous')) return { kind: 'absent' };
    throw bad('a line is not "<oid> <type> <size>"');
  });
}

/** One answer of `cat-file --batch`: an object (its bytes are copied out only on request) or `missing`/`ambiguous`. */
type BatchRecord =
  | { readonly kind: 'found'; readonly type: string; readonly size: number; bytes(): Uint8Array }
  | { readonly kind: 'absent' };

/**
 * Parses the output of `git cat-file --batch` for exactly `expected` requests, in request order. Each answer is
 * a header line `<oid> <type> <size>` followed by exactly `size` bytes and a newline, or `<spec> missing` or
 * `<spec> ambiguous`. The size, never a scan for newlines, says where a body ends, so a body holding
 * header-looking lines or NUL cannot desynchronise the stream. Anything else throws `git_failed`.
 */
function parseObjectBatch(out: Uint8Array, expected: number): BatchRecord[] {
  const buffer = Buffer.from(out.buffer, out.byteOffset, out.byteLength);
  const records: BatchRecord[] = [];
  let at = 0;
  const bad = (why: string): SourceTreeError => new SourceTreeError('git_failed', `git cat-file --batch output is malformed: ${why}`);
  while (records.length < expected) {
    const eol = buffer.indexOf(0x0a, at);
    if (eol === -1) throw bad(`${String(records.length)} of ${String(expected)} answers`);
    const header = buffer.toString('utf8', at, eol);
    at = eol + 1;
    if (header.endsWith(' missing') || header.endsWith(' ambiguous')) {
      records.push({ kind: 'absent' });
      continue;
    }
    const match = /^([0-9a-f]{40}|[0-9a-f]{64}) ([a-z]+) ([0-9]+)$/.exec(header);
    if (match === null) throw bad('a header line is not "<oid> <type> <size>"');
    const size = Number(match[3]);
    if (!Number.isSafeInteger(size) || at + size + 1 > buffer.length || buffer[at + size] !== 0x0a) throw bad('a body does not match its declared size');
    const start = at;
    records.push({ kind: 'found', type: match[2] as string, size, bytes: () => Uint8Array.from(buffer.subarray(start, start + size)) });
    at += size + 1;
  }
  if (at !== buffer.length) throw bad('unexpected output after the last answer');
  return records;
}
