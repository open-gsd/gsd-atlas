/**
 * The diff check (D-27 to D-29 in 05-CONTEXT.md; ADR 31 decision 6, Proposed): what a command of the agent changed, told
 * apart from what others changed by looking just before it and just after it. It reads the working tree and the ledger,
 * changes and reverts nothing, and stores paths, hashes, rule ids, keys and counts, never source text.
 *
 * A session is held only to uses it added. A use is counted per rule and key, and over all files a command changed, so
 * that a move adds none. A file that matches HEAD after a command brings no break: what it holds is committed, so commit
 * and CI judge it, and HEAD may have moved because the command brought commits in. A file whose bytes are those HEAD has
 * matches it, also where git would convert its line endings into another blob: nobody changed it.
 *
 * A use that only advises is counted the same way. One the command added is given as advice, and holds nobody.
 *
 * What the rules could not tell is asked per rule: a use is not counted where a count that was recorded before the command
 * is of a rule that was not loaded, or of a source of facts that was missing. So a use of a rule that was not loaded
 * before, in a file that was already changed before the command and that the command changes again, is not counted.
 *
 * A command waits `BEFORE_WAIT_MS` at most for the look before it, and the rest of that look goes on beside the command.
 * Until it ends the command has a note as its record. A look after it, or Stop, waits for the record within its own
 * deadline. What the look read once the command was let go is kept only where the file system says that the file was not
 * changed since: else the file is one the look did not reach. So a file the command changed early is said to be
 * unchecked, never unchanged, and no use is told as new that may have come from it. Commands that begin while no command
 * of a look has been let go, and the session has edited nothing, share that look.
 *
 * A look that does not finish, at its deadline or by a fault, loses nothing. One before a command keeps what it got:
 * the hash of every file, then what the uncommitted files hold, as far as its time lets it. A file it did not reach is
 * unchecked when the command changes it, and no use of another file is then told as new, since the use may have come
 * from there. Without the hashes it leaves a note alone, so that the look after it says the rules were not checked and
 * calls no file another's. One after a command keeps the record, which the next look or Stop finishes: only files still
 * as the command left them, or as the session itself left them since, are counted then. After its time is over a look
 * judges no further file.
 *
 * A file that git does not hash within its share of a look's time is left out of that look alone, and the next one tries
 * it again. The record of a look before a command notes what lstat tells of it. Where the command changed such a file, or
 * that can not be told, the rules are unchecked for it and count no use in it. Where it also held something before the
 * command, no use of another file is told as new, since the use may have come from there.
 *
 * The protected files are not counted: any change of one that the command leaves differing from HEAD is a break. A file
 * Atlas wrote because a person asked is not the command's (plan 05-29).
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { systemClock } from '../facts/index.ts';
import type { Clock } from '../facts/index.ts';
import type { Judged, JudgedBreak, Ledger, OpenBreak, Snapshot } from '../guide/index.ts';
import { isCodeFile, PROFILE_CONCEPT_PATH, PROTECTED_RULE_ID, protectedFindings } from '../rulebook/index.ts';
import type { FileChange, Finding } from '../rulebook/index.ts';
import { stampOf } from '../source-tree/index.ts';
import type { KeptHashes, SourceTree } from '../source-tree/index.ts';
import { writtenForPerson } from './person-writes.ts';

/** How long one look at the working tree may take before the event goes on without it. */
export const DIFF_CHECK_DEADLINE_MS = 1_500;
/** How long a command waits for the look before it. The rest of the look goes on beside the command. */
export const BEFORE_WAIT_MS = 300;
/** How far behind the clock the time a file system gives a change may be: some step in ticks of the kernel. */
const FILE_TIME_SLACK_MS = 20;
/** The largest file that is compared with HEAD byte for byte: git is not asked for a larger blob. */
const CONVERTED_MAX_BYTES = 2 * 1024 * 1024;
/** The part of its time that a look before a command leaves for writing its record. */
const WRITING_SHARE = 0.2;
/** How many files that sessions changed are remembered for the order of a look: the oldest is dropped first. */
const KEPT_CHANGED = 5_000;

export interface DiffRepo {
  readonly tree: SourceTree;
  readonly worktree: string;
}

type Unchecked = Judged['unchecked'];

interface InSession {
  readonly session_id: string;
}

/** What Stop asks: the session's breaks that are still there, and the files that are not its own. */
export interface StopResult {
  /** Breaks recorded open whose file still holds more uses than before the session added them. */
  readonly open: readonly JudgedBreak[];
  /** Breaks recorded open in a file the rules cannot read now. They stay recorded and hold nobody. */
  readonly unread: readonly OpenBreak[];
  /** Breaks recorded open that are proved gone. */
  readonly resolved: readonly OpenBreak[];
  /** The rules that could not be checked for a file that was looked at. */
  readonly unchecked: Unchecked;
  /** Files differing from HEAD that this session did not leave that way, each said once. */
  readonly elsewhere: readonly { readonly path: string }[];
}

export interface DiffResult extends StopResult {
  /** What changed while the command ran. `before` is null for a new file and for one that was already changed. */
  readonly changes: readonly FileChange[];
  /** The breaks the command added. */
  readonly breaks: readonly JudgedBreak[];
  /** The uses the command added that a rule only advises on. */
  readonly advice: readonly JudgedBreak[];
}

/** A file as a tool call leaves it; a null text is one that is deleted or moved away. */
export interface LeftFile {
  readonly path: string;
  readonly text: string | null;
}

/** A command that was let go. `rest` settles when the look before it has ended, and rejects as that look did. */
export interface Started {
  readonly rest: Promise<void>;
}

/** A look before one or more commands that has not ended. */
export interface LookUnderWay {
  /** The worktree and the session it looks for. */
  readonly scope: string;
  /** The commands whose record it is, each with the ledger to write it to. */
  readonly commands: Map<string, Ledger>;
  /** Those that have ended meanwhile, each with when: their record is marked so. */
  readonly ran: Map<string, number>;
  /** When the first of its commands was let go, by the time of the file system. Undefined: none runs yet. */
  released: number | undefined;
  /** Whether a command that begins now takes this look for its own. */
  joinable: boolean;
  rest: Promise<void>;
}

/** The looks under way, by command: the host keeps them from one request to the next. */
export type LooksUnderWay = Map<string, LookUnderWay>;

export interface DiffCheck<R extends DiffRepo> {
  /**
   * Records the files as they are now, under the command's id, with what the uncommitted ones hold as far as its time
   * lets it. It settles when that is done or `BEFORE_WAIT_MS` have passed, whichever is first. A look that fails before
   * then, without the files in time, leaves a note alone and rejects.
   */
  before(repo: R, session: InSession, commandId: string): Promise<Started>;
  /**
   * What changed since `before`, taking its record once that is worked out. Without one, nothing is held against the
   * session.
   */
  after(repo: R, session: InSession, commandId: string): Promise<DiffResult>;
  atStop(repo: R, session: InSession): Promise<StopResult>;
  /**
   * Notes that a command of the session is about to run, or has run, while the check is off. No git runs and no file is
   * read. The next look calls no file another's that differs from HEAD by then. A command that is still running keeps a
   * note of its own: a look after it says the rules were not checked. That note is taken away where the command also ends
   * unwatched.
   */
  unwatched(repo: R, session: InSession, commandId: string, moment: 'before' | 'after'): Promise<void>;
  /** Notes what an edit that was let through is about to leave, so that it counts as the session's own. No git runs. */
  letThrough(repo: R, session: InSession, files: readonly LeftFile[]): Promise<void>;
}

/**
 * A use as it is counted. `advice_only`: it is counted like any other and never told as a break, as a use of an advising
 * rule is, and a global that browsers have too in a file that loads no Node module (D-54).
 */
export type FoundUse = JudgedBreak & { readonly advice_only?: true };

/**
 * Every use in a text that a rule would block, and every one that it only advises on, one entry for each use,
 * and the rules that could not tell: nothing is known of what the file has for those. Null findings: nothing is known of
 * the file at all. Asked without a text, the rules name themselves as unchecked for the file, and without a file for
 * every one.
 */
export interface FileFindings {
  readonly findings: readonly FoundUse[] | null;
  readonly unchecked: Unchecked;
  /**
   * Whether the rules can tell of this rule and key where `missing` is what they could not. A rule may have facts from
   * several sources, so one that is listed as unchecked may still decide some keys. Without this it decides none. The
   * answer is about no file, so that of one text serves for another.
   */
  readonly decides?: (rule: string, key: string, missing: Unchecked) => boolean;
  /**
   * The ids of the rules of the repository and the shared folder that were loaded. Given where one of the two is listed as
   * unchecked: a rule that is not named here was then not there to look.
   */
  readonly loaded?: readonly string[];
}

/** The times of a file system, as far as they tell what a command wrote. */
export interface FileTimes {
  now(): number;
  /** See `lastChange`. */
  changedAt(worktree: string, file: string): Promise<number | undefined>;
}

export interface DiffCheckDeps<R extends DiffRepo> {
  sourceTree(repo: R): SourceTree;
  ledgerOf(): Promise<Ledger | undefined>;
  /** What the rules say of one text; see `FileFindings`. */
  findingsOf(repo: R, path: string | null, content: string | null): Promise<FileFindings>;
  readonly clock?: Pick<Clock, 'after' | 'now'>;
  readonly deadlineMs?: number;
  /** How long a command waits for the look before it at most. Default: `BEFORE_WAIT_MS`. */
  readonly beforeWaitMs?: number;
  /** When a command ended and when a file was last changed, both by the file system. Default: the system's. */
  readonly times?: FileTimes;
  /** The files that sessions changed, where the host keeps them from one request to the next. */
  readonly changed?: Set<string>;
  /** The looks before commands that have not ended, where the host keeps them from one request to the next. */
  readonly looks?: LooksUnderWay;
  /**
   * The file hashes the host keeps from one request to the next, so that a look reads only what changed. With them, a
   * file that can not be hashed in time holds up no other one.
   */
  readonly hashes?: KeptHashes;
  /**
   * Told before a look asks `findingsOf`: it asks of `files`, the uncommitted code files, and `changed` more answers are
   * about files that sessions changed in this worktree. So that the host can keep them all.
   */
  readonly expecting?: (repo: R, files: readonly string[], changed: number) => void;
}

type Counts = NonNullable<Snapshot[string]['breaks']>;

/** A record a look has to finish. */
type Due = ReturnType<Ledger['snapshots']>[number];

/** The files at one moment. */
interface State {
  /** The blob id of each file's content, null for one that is gone. Ignored and excluded files are not in it. */
  readonly hashes: ReadonlyMap<string, string | null>;
  /** The paths that differ from HEAD of the worktree. */
  readonly dirty: readonly string[];
  /** The blob id of each file HEAD has. */
  readonly committed: ReadonlyMap<string, string>;
  /** The files that were not hashed in time: of their content this look knows nothing. They are in none of the above. */
  readonly slow: ReadonlySet<string>;
}

const NOTHING: DiffResult = { changes: [], breaks: [], advice: [], open: [], unread: [], resolved: [], unchecked: [], elsewhere: [] };

/** Keys of a record that name no file: a path from the worktree root never starts with `/`. */
const MARK: Snapshot[string] = { hash: null, breaks: null };
/** The look before the command did not finish: the record says nothing of the files. */
const UNREAD = '/unread';
/**
 * The command has run, and no look has finished the record yet. The `hash` of the entry is when the command ended, as the
 * look after it was told: in milliseconds, and null in a record of an older Atlas.
 */
const RAN = '/ran';
const ranAt = (ended: number): Snapshot[string] => ({ hash: String(ended), breaks: null });
/** When the command of `record` ended; undefined where the record does not hold that. */
const endOf = (record: Snapshot): number | undefined => {
  const at = Number(record[RAN]?.hash ?? Number.NaN);
  return Number.isFinite(at) ? at : undefined;
};
/**
 * A command ran while the check was off: what it wrote is not known to be the session's or another's. A note holds this
 * key and `UNREAD`, so that nothing is noted in it. It counts nothing, and the look that finds one says nothing of the
 * files that differ from HEAD. There are two kinds. The session's note is one record under this id, with `RAN`, so that
 * the next look finds it. A command that began unwatched has one under its own id until it ends, so that only the look
 * after it finds it, also when another look has ended the session's note by then.
 */
const UNWATCHED = '/unwatched';
/** A look read the files after the command; `/left/<path>` holds what each changed one was then. */
const LEFT = '/left';
const leftKey = (file: string): string => `${LEFT}/${file}`;
/** `/unreached/<path>`: the look before the command did not judge this uncommitted file. */
const UNREACHED = '/unreached/';
const unreachedKey = (file: string): string => `${UNREACHED}${file}`;
/**
 * `/slow/<path>`: the look before the command could not hash this file in time, or the file was changed while that look
 * still read. Its `hash` is what lstat told of a file of the first kind, and null where that says nothing and for one of
 * the second.
 */
const SLOW = '/slow/';
const slowKey = (file: string): string => `${SLOW}${file}`;
const filesOf = (record: Snapshot): string[] => Object.keys(record).filter((key) => !key.startsWith('/'));

/**
 * The places a command's changes are held to. The shared folder is not one: as a rule it lies outside the worktree, where git
 * sees nothing, and a rule file inside is protected by its front matter.
 */
const PLACES = { profilePath: PROFILE_CONCEPT_PATH };
/** A file that may be protected, by its place or by its front matter: no other one is read for it. */
const mayBeProtected = (file: string): boolean => /\.md$|^okf\/atlas\//i.test(file);

const asBreak = ({ rule, approved_way, facts, path: target, key, draft }: Finding): JudgedBreak => ({
  rule,
  approved_way,
  facts,
  target,
  key,
  ...(draft === undefined ? {} : { draft }),
});

const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const fingerprintOfText = (text: string): string => createHash('sha256').update(text).digest('hex');
const counterOf = (rule: string, key: string | undefined): string => `${rule}\n${key ?? ''}`;
const identityOf = ({ rule, target, key }: JudgedBreak): string => JSON.stringify([rule.id, target, key ?? '']);

/** When a file was last written, and 0 where that can not be asked. */
async function writtenAt(file: string): Promise<number> {
  try {
    return (await fs.lstat(file)).mtimeMs;
  } catch {
    return 0;
  }
}

/**
 * When `file` of the worktree was last changed, by its mtime or its ctime, whichever is later. Of a file that is gone, the
 * nearest folder that is left says when something in it was last taken away or added. Undefined where nothing tells.
 */
async function lastChange(worktree: string, file: string): Promise<number | undefined> {
  for (let at = file; ; at = path.posix.dirname(at)) {
    try {
      const { mtimeMs, ctimeMs } = await fs.lstat(path.join(worktree, at));
      return Math.max(mtimeMs, ctimeMs);
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (at === '.' || (code !== 'ENOENT' && code !== 'ENOTDIR')) return undefined;
    }
  }
}

/** Whether `file` of the worktree was changed at or after `since`. */
async function changedSince(worktree: string, file: string, since: number): Promise<boolean> {
  const at = await lastChange(worktree, file);
  return at !== undefined && at >= since - FILE_TIME_SLACK_MS;
}

/** Ends the work of a look whose time is over: nobody waits for it any more, and nothing it finds is written. */
function inTime(expired: () => boolean): void {
  if (expired()) throw new Error('the diff check passed its deadline');
}

const eachOnce = <T>(items: readonly T[], of: (item: T) => string): T[] => [...new Map(items.map((item) => [of(item), item])).values()];
const onceEach = (unchecked: Unchecked): Unchecked =>
  eachOnce(unchecked, (each) => `${each.rule_id}\n${each.reason}`).sort((a, b) => order(a.rule_id, b.rule_id) || order(a.reason, b.reason));

/** The uses of each rule and key, with one of the findings that says what it is. */
function tally(findings: readonly FoundUse[]): Map<string, { readonly finding: FoundUse; count: number }> {
  const counted = new Map<string, { readonly finding: FoundUse; count: number }>();
  for (const finding of findings) {
    const counter = counterOf(finding.rule.id, finding.key);
    const known = counted.get(counter);
    if (known === undefined) counted.set(counter, { finding, count: 1 });
    else known.count += 1;
  }
  return counted;
}

const countsOf = (findings: readonly FoundUse[]): Counts =>
  [...tally(findings).values()].map(({ finding, count }) => ({ rule: finding.rule.id, key: finding.key ?? '', count }));

/** What one look, now or as a record keeps it, could not tell, and the rules it had loaded where a bundle was unread. */
type Look = Pick<Snapshot[string], 'unchecked' | 'loaded'> | Pick<FileFindings, 'unchecked' | 'loaded'>;

/** The reasons that are about one file: what could not be told of it says nothing of another. */
const ABOUT_ONE_FILE: ReadonlySet<string> = new Set(['parse_failed', 'file_too_large', 'language_not_supported', 'look_unfinished']);

/**
 * Whether `rule` was there for `look`. A rule file or a shared folder that can not be read is listed under the part of a
 * rule's id before the first `/`, and then a rule is there only if it is named among the loaded ones.
 */
const wasLoaded = (rule: string, { unchecked = [], loaded }: Look): boolean => {
  const bundle = rule.split('/', 1)[0];
  return !unchecked.some((each) => each.rule_id === bundle) || loaded?.includes(rule) === true;
};

/**
 * Whether a use of `rule` and `key` could be told of by every one of these looks: the rule was loaded, and its facts were
 * there, as `decides` says, or without it, the rule is not listed.
 */
const known = (decides: FileFindings['decides'], rule: string, key: string, ...looks: readonly Look[]): boolean => {
  if (!looks.every((look) => wasLoaded(rule, look))) return false;
  const missing = looks.flatMap((look) => (look.unchecked ?? []) as Unchecked);
  return decides?.(rule, key, missing) ?? !missing.some((each) => each.rule_id === rule);
};

export function createDiffCheck<R extends DiffRepo>(deps: DiffCheckDeps<R>): DiffCheck<R> {
  const clock = deps.clock ?? systemClock;
  const times: FileTimes = deps.times ?? { now: () => systemClock.now(), changedAt: lastChange };
  const deadlineMs = deps.deadlineMs ?? DIFF_CHECK_DEADLINE_MS;
  const beforeWaitMs = deps.beforeWaitMs ?? BEFORE_WAIT_MS;
  const changed = deps.changed ?? new Set<string>();
  const looks: LooksUnderWay = deps.looks ?? new Map();
  const scopeOf = (repo: R, session: string): string => JSON.stringify([repo.worktree, session]);
  const commandOf = (repo: R, session: string, commandId: string): string => JSON.stringify([repo.worktree, session, commandId]);
  const underWay = (scope: string): LookUnderWay[] => [...new Set(looks.values())].filter((look) => look.scope === scope);
  const changedKey = (repo: R, session: string, file: string): string => JSON.stringify([repo.worktree, session, file]);

  function rememberChanged(repo: R, session: string, files: readonly string[]): void {
    for (const file of files) {
      changed.delete(changedKey(repo, session, file));
      changed.add(changedKey(repo, session, file));
    }
    for (const oldest of changed) {
      if (changed.size <= KEPT_CHANGED) break;
      changed.delete(oldest);
    }
  }

  /** `files` in the order a look judges them: those the session changed, then those that were written last. */
  async function inTurn(repo: R, session: string, files: readonly string[]): Promise<readonly string[]> {
    const own = (file: string): number => Number(changed.has(changedKey(repo, session, file)));
    const at = new Map(await Promise.all(files.map(async (file) => [file, await writtenAt(path.join(repo.worktree, file))] as const)));
    return [...files].sort((a, b) => own(b) - own(a) || (at.get(b) ?? 0) - (at.get(a) ?? 0) || order(a, b));
  }

  /**
   * `work`, or a rejection at the deadline. `expired` tells the work that nothing it finds may be written any more. The
   * work reads the repository through `at`, whose git processes end with the deadline, and with the work at the latest,
   * and which hashes only the files whose hash is not kept.
   */
  async function bounded<T>(repo: R, work: (at: R, expired: () => boolean) => Promise<T>): Promise<T> {
    const over = new AbortController();
    const started = clock.now();
    const kept = deps.hashes === undefined ? {} : { kept: deps.hashes, timeLeft: () => deadlineMs - (clock.now() - started) };
    const at: R = { ...repo, tree: deps.sourceTree(repo).during({ signal: over.signal, ...kept }) };
    let cancel = (): void => undefined;
    const late = new Promise<never>((_resolve, reject) => {
      cancel = clock.after(deadlineMs, () => {
        reject(new Error('the diff check passed its deadline'));
        over.abort();
      });
    });
    try {
      return await Promise.race([work(at, () => over.signal.aborted), late]);
    } finally {
      cancel();
      over.abort();
    }
  }

  /** The files now. `remembered` are paths to look for beside those git knows. */
  async function stateOf(repo: R, remembered: readonly string[]): Promise<State> {
    const tree = deps.sourceTree(repo);
    const [snapshot, worktrees] = await Promise.all([tree.snapshot(repo.worktree), tree.worktrees()]);
    // HEAD of this worktree: a linked worktree has its own.
    const head = worktrees.find((each) => each.path === repo.worktree)?.head ?? null;
    const entries = head === null ? [] : (await tree.listTree(head)).entries;
    const committed = new Map(entries.filter((each) => each.type === 'blob').map((each) => [each.path, each.oid]));
    const hashes = new Map<string, string | null>(snapshot.files);
    for (const file of await unconverted(repo, hashes, committed)) hashes.set(file, committed.get(file) as string);
    const slow = new Set(snapshot.slowPaths);
    const unlisted = [...new Set([...committed.keys(), ...remembered])].filter((file) => !snapshot.files.has(file) && !slow.has(file));
    if (unlisted.length > 0) {
      const present = await tree.hashPaths(repo.worktree, unlisted);
      for (const file of present.slowPaths ?? []) slow.add(file);
      // A path that is on disk and not listed is left out on purpose: it is not looked at.
      for (const file of unlisted) if (!present.files.has(file) && !slow.has(file)) hashes.set(file, null);
    }
    const dirty = [...hashes].filter(([file, hash]) => (committed.get(file) ?? null) !== hash).map(([file]) => file);
    deps.expecting?.(repo, dirty.filter(isCodeFile), changedIn(repo));
    return { hashes, dirty: dirty.sort(order), committed, slow };
  }

  /**
   * The files of `hashes` that hold the bytes HEAD has and have another id: git converts line endings as it hashes, so a
   * file that was committed with both kinds looks changed on a fresh clone. Only a file with a carriage return can, and
   * git is asked for no other blob.
   */
  async function unconverted(repo: R, hashes: State['hashes'], committed: State['committed']): Promise<readonly string[]> {
    const read: { readonly file: string; readonly id: string; readonly bytes: Buffer }[] = [];
    // One after the other: a repository may have very many changed files.
    for (const [file, hash] of hashes) {
      const id = committed.get(file);
      if (id === undefined || hash === null || hash === id) continue;
      try {
        const at = path.join(repo.worktree, file);
        const stats = await fs.lstat(at);
        const bytes = stats.isFile() && stats.size <= CONVERTED_MAX_BYTES ? await fs.readFile(at) : undefined;
        if (bytes?.includes('\r') === true) read.push({ file, id, bytes });
      } catch {
        // A file that can not be read is taken as its hash says.
      }
    }
    if (read.length === 0) return [];
    const { blobs } = await deps.sourceTree(repo).readBlobs([...new Set(read.map(({ id }) => id))]);
    return read.flatMap(({ file, id, bytes }) => (bytes.equals(blobs.get(id) ?? new Uint8Array()) ? [file] : []));
  }

  /** How many of the remembered files that sessions changed are of this worktree. */
  function changedIn(repo: R): number {
    const start = `${JSON.stringify([repo.worktree]).slice(0, -1)},`;
    return [...changed].filter((key) => key.startsWith(start)).length;
  }

  /** What lstat tells of a file, and null where it is gone or that says nothing of what it holds. */
  async function stampNow(repo: R, file: string): Promise<string | null> {
    try {
      const stamp = stampOf(await fs.lstat(path.join(repo.worktree, file), { bigint: true }), deps.hashes?.now() ?? systemClock.now());
      return stamp.unsure ? null : stamp.text;
    } catch {
      return null;
    }
  }

  /**
   * The files that the record or this look has no hash of, and that are not proved to be as before the command. `held`:
   * it had content then.
   */
  async function unhashed(repo: R, record: Snapshot, state: State): Promise<ReadonlyArray<{ readonly file: string; readonly held: boolean }>> {
    const found: { readonly file: string; readonly held: boolean }[] = [];
    for (const [key, { hash: then }] of Object.entries(record)) {
      if (!key.startsWith(SLOW)) continue;
      const file = key.slice(SLOW.length);
      if (then === null || (await stampNow(repo, file)) !== then) found.push({ file, held: true });
    }
    for (const file of state.slow) {
      if (Object.hasOwn(record, slowKey(file))) continue;
      found.push({ file, held: Object.hasOwn(record, file) && record[file]?.hash !== null });
    }
    return found;
  }

  /** The texts of the blobs git has, by id. */
  async function blobTexts(repo: R, ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
    if (ids.length === 0) return new Map();
    const { blobs } = await deps.sourceTree(repo).readBlobs([...new Set(ids)]);
    const decoder = new TextDecoder();
    return new Map([...blobs].flatMap(([id, bytes]) => (bytes === null ? [] : [[id, decoder.decode(bytes)]])));
  }

  /**
   * The breaks of `atlas/protected-files` among `files`. Each is held to what HEAD has, not to how the command found it, so
   * that a break stands until the file is back, a draft is one, or a person had Atlas write it.
   */
  async function guardedIn(repo: R, state: State, files: readonly string[]): Promise<readonly JudgedBreak[]> {
    const dirty = new Set(state.dirty);
    const wanted = files.filter((file) => dirty.has(file) && mayBeProtected(file));
    if (wanted.length === 0) return [];
    const texts = await blobTexts(repo, wanted.flatMap((file) => state.committed.get(file) ?? []));
    const changes = await Promise.all(
      wanted.map(async (file): Promise<FileChange> => {
        const head = state.committed.get(file);
        // A file that can not be read is still changed: its place alone may protect it.
        const after = state.hashes.get(file) === null ? null : ((await textOf(repo, file)) ?? '');
        return { path: file, before: head === undefined ? null : (texts.get(head) ?? ''), after };
      }),
    );
    const theirs = changes.filter(({ path: file, after }) => after === null || !writtenForPerson(repo.worktree, file, after));
    return protectedFindings(theirs, PLACES).findings.map(asBreak);
  }

  async function textOf(repo: R, file: string): Promise<string | undefined> {
    const read = await deps.sourceTree(repo).readText(repo.worktree, file);
    return read.kind === 'ok' ? read.text : undefined;
  }

  /** What the rules say was not checked when a look could not read what it needed. */
  async function notLooked(repo: R, file: string | null, reason: Unchecked[number]['reason'] = 'look_unfinished'): Promise<Unchecked> {
    return (await deps.findingsOf(repo, file, null)).unchecked.map(({ rule_id }) => ({ rule_id, reason }));
  }

  /** What `findingsOf` says of a text. A deleted file and a file that is no code hold nothing. */
  async function findingsIn(repo: R, file: string, text: string | null | undefined, tooLarge = false): Promise<FileFindings> {
    if (!isCodeFile(file) || text === null) return { findings: [], unchecked: [] };
    if (text !== undefined) return deps.findingsOf(repo, file, text);
    return { findings: null, unchecked: await notLooked(repo, file, tooLarge ? 'file_too_large' : 'look_unfinished') };
  }

  /** What tells one text of a file from another across events: its own hash, which needs no git. */
  async function fingerprint(repo: R, file: string, hash: string | null): Promise<string | null> {
    if (hash === null) return null;
    const text = await textOf(repo, file);
    return text === undefined ? `blob:${hash}` : fingerprintOfText(text);
  }

  const noted = (repo: R, state: State, files: readonly string[]) =>
    Promise.all(files.map(async (file) => ({ path: file, hash: await fingerprint(repo, file, state.hashes.get(file) ?? null) })));

  /** The session's open breaks, parted into those still there, those that are gone and those nothing can tell of. */
  async function stillOpen(
    repo: R,
    ledger: Ledger,
    session: string,
    state: State,
    moment: 'after' | 'stop',
    expired: () => boolean,
  ): Promise<Pick<DiffResult, 'open' | 'unread' | 'resolved' | 'unchecked'>> {
    const open: JudgedBreak[] = [];
    const unread: OpenBreak[] = [];
    const resolved: OpenBreak[] = [];
    const unchecked: Unchecked[number][] = [];
    const files = new Map<string, Promise<FileFindings>>();
    const readNow = async (file: string): Promise<FileFindings> => {
      const read = await deps.sourceTree(repo).readText(repo.worktree, file);
      if (read.kind === 'missing') return { findings: [], unchecked: [] };
      return findingsIn(repo, file, read.kind === 'ok' ? read.text : undefined, read.kind === 'too_large');
    };
    const recorded = ledger.openBreaks(repo.worktree, session);
    const guarded = await guardedIn(
      repo,
      state,
      recorded.filter((broken) => broken.rule === PROTECTED_RULE_ID).map((broken) => broken.target),
    );
    for (const broken of recorded) {
      if (broken.rule === PROTECTED_RULE_ID) {
        const now = guarded.find((each) => each.target === broken.target);
        if (now !== undefined) open.push({ ...now, baseline: 0, moment });
        if (now === undefined || (now.key ?? '') !== broken.key) resolved.push(broken);
        continue;
      }
      inTime(expired);
      let judged = files.get(broken.target);
      if (judged === undefined) files.set(broken.target, (judged = readNow(broken.target)));
      const look = await judged;
      const { findings, unchecked: skipped, decides } = look;
      unchecked.push(...skipped);
      if (findings === null || !known(decides, broken.rule, broken.key, look)) {
        unread.push(broken);
        continue;
      }
      const now = tally(findings).get(counterOf(broken.rule, broken.key));
      const baseline = broken.baseline ?? 0;
      if (now !== undefined && now.finding.advice_only !== true && now.count > baseline) open.push({ ...now.finding, baseline, moment });
      else resolved.push(broken);
    }
    return { open, unread, resolved, unchecked };
  }

  /** The changed files that are not the session's own, or not as it left them, and not said before. Notes them as said. */
  async function elsewhereIn(
    repo: R,
    ledger: Ledger,
    session: string,
    state: State,
    own: ReadonlySet<string>,
    expired: () => boolean,
  ): Promise<DiffResult['elsewhere']> {
    const found = await noted(repo, state, state.dirty.filter((file) => !own.has(file)));
    if (expired()) return [];
    const known = ledger.knownFiles(repo.worktree, session);
    const unsaid = found.filter(({ path: file, hash }) => !known.has(file) || known.get(file) !== hash);
    ledger.noteFiles(repo.worktree, session, unsaid);
    return unsaid.map(({ path: file }) => ({ path: file }));
  }

  /** The texts the command's record names by hash: what clean files held, which git has. */
  function committedTexts(repo: R, record: Snapshot, files: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const wanted = files.flatMap((file) => {
      const entry = Object.hasOwn(record, file) ? record[file] : undefined;
      return entry?.breaks === null && entry.hash !== null ? [entry.hash] : [];
    });
    return blobTexts(repo, wanted);
  }

  /**
   * What changed against the record, and the uses that were added. `cautious`: a file that is not counted may have been
   * changed by the command all the same, so a use that left it may be one the command moved.
   */
  async function compare(
    repo: R,
    record: Snapshot,
    state: State,
    counts: (file: string) => boolean,
    cautious: boolean,
    expired: () => boolean,
  ): Promise<Pick<DiffResult, 'changes' | 'breaks' | 'advice' | 'unchecked'> & { readonly paths: readonly string[] }> {
    const entryOf = (file: string) => (Object.hasOwn(record, file) ? record[file] : undefined);
    // A file that was not hashed before the command has nothing to be compared by here.
    const every = differingIn(record, state).filter((file) => !Object.hasOwn(record, slowKey(file)));
    const differing = every.filter(counts);
    const unchecked: Unchecked[number][] = [];
    const texts = await committedTexts(repo, record, every);
    const judge = (file: string, text: string | null | undefined): Promise<FileFindings> => {
      inTime(expired);
      return findingsIn(repo, file, text);
    };
    const paths: string[] = [];
    const changes: FileChange[] = [];
    const looked: { readonly was: Counts; readonly is: FileFindings & { readonly findings: readonly FoundUse[] }; readonly looks: readonly Look[] }[] = [];
    let decides: FileFindings['decides'];
    // What was not counted before the command in a file that it changed: a use may have moved from there to another.
    const movable: Look[] = [];
    const dirty = new Set(state.dirty);
    // What files that are now as HEAD has them hold, where the record had something else.
    const arrived = new Set(every.flatMap((file) => (dirty.has(file) ? [] : (state.hashes.get(file) ?? []))));
    for (const file of differing) {
      const entry = entryOf(file);
      const clean = entry?.breaks === null && entry.hash !== null ? texts.get(entry.hash) : undefined;
      const after = state.hashes.get(file) === null ? null : await textOf(repo, file);
      // What Atlas wrote because a person asked is not the command's: it is said as changed elsewhere.
      if (typeof after === 'string' && writtenForPerson(repo.worktree, file, after)) continue;
      paths.push(file);
      changes.push({ path: file, before: clean ?? null, after: after ?? null });
      if (entry !== undefined && entry.breaks !== null) {
        movable.push({ loaded: entry.loaded, unchecked: entry.unchecked?.filter(({ reason }) => !ABOUT_ONE_FILE.has(reason)) });
      }
      // A file that is gone is not dirty where HEAD never had it, and what it held uncommitted may have moved.
      const uncommitted = after === null && entry !== undefined && (entry.breaks !== null || Object.hasOwn(record, unreachedKey(file)));
      if (!dirty.has(file) && !uncommitted) continue;
      // Uncommitted content that the command committed under another path went there, so no use moved from here.
      if (uncommitted && arrived.has(entry.hash ?? '')) continue;
      let was: Counts | null;
      // A use that the rules could not tell of in either text is not counted: what the file had or has of it is not known.
      // A text that is judged now, a clean file's or none at all, is unknown only as the rules are today.
      let earlier: Look = { unchecked: entry?.unchecked, loaded: entry?.loaded };
      if (entry === undefined || entry.hash === null) was = [];
      else if (entry.breaks !== null) was = entry.breaks;
      else {
        const found = await judge(file, clean);
        was = found.findings === null ? null : countsOf(found.findings);
        earlier = found;
        decides ??= found.decides;
      }
      const is = await judge(file, after);
      decides ??= is.decides;
      unchecked.push(...((earlier.unchecked ?? []) as Unchecked), ...is.unchecked);
      if (was === null || is.findings === null) continue;
      looked.push({ was, is: { ...is, findings: is.findings }, looks: [earlier, is] });
    }
    // Asked once every text is read: a deleted file brings no `decides` of its own, and what it held may have moved.
    const counted = looked.map(({ was, is, looks }) => {
      const tells = (rule: string, key: string): boolean => known(decides, rule, key, ...looks, ...movable);
      return { was: was.filter(({ rule, key }) => tells(rule, key)), is: tally(is.findings.filter(({ rule, key }) => tells(rule.id, key ?? ''))) };
    });

    const before = new Map<string, number>();
    const now = new Map<string, number>();
    const add = (totals: Map<string, number>, counter: string, count: number) => totals.set(counter, (totals.get(counter) ?? 0) + count);
    for (const { was, is } of counted) {
      for (const { rule, key, count } of was) add(before, counterOf(rule, key), count);
      for (const [counter, { count }] of is) add(now, counter, count);
    }
    let breaks: JudgedBreak[] = [];
    let advice: JudgedBreak[] = [];
    for (const { was, is } of counted) {
      const held = new Map(was.map(({ rule, key, count }) => [counterOf(rule, key), count]));
      for (const [counter, { finding, count }] of is) {
        const grown = (now.get(counter) ?? 0) - (before.get(counter) ?? 0);
        const had = held.get(counter) ?? 0;
        // A use that moved in from another file of the command is not one it added.
        if (grown > 0 && count > had) {
          const { advice_only: advised, ...use } = finding;
          (advised === true ? advice : breaks).push({ ...use, baseline: Math.max(had, count - grown), moment: 'after' });
        }
      }
    }
    let givenAway = false;
    // Gone when the look read it and gone now: nothing shows that the command took it away, so it is held to no
    // protected rule. It counts as the session's own, since the command may have.
    const gone: string[] = [];
    for (const { file, held } of await unhashed(repo, record, state)) {
      unchecked.push(...(await judge(file, undefined)).unchecked);
      if (mayBeProtected(file)) unchecked.push({ rule_id: PROTECTED_RULE_ID, reason: 'look_unfinished' });
      givenAway ||= held && isCodeFile(file);
      if (entryOf(file)?.hash === null && state.hashes.get(file) === null) gone.push(file);
      else if (state.hashes.has(file) && (!cautious || counts(file))) paths.push(file);
    }
    if (breaks.length + advice.length > 0 && (givenAway || mayComeFromUnreached(record, every, texts))) {
      unchecked.push(...[...breaks, ...advice].map(({ rule }) => ({ rule_id: rule.id, reason: 'look_unfinished' as const })));
      breaks = [];
      advice = [];
    }
    if (cautious && breaks.length + advice.length > 0) {
      const mayBeMoved = await takenFrom(repo, record, state, every.filter((file) => !counts(file)), texts, judge);
      const moved = [...breaks, ...advice].filter(({ rule, key }) => mayBeMoved(counterOf(rule.id, key)));
      unchecked.push(...moved.map(({ rule }) => ({ rule_id: rule.id, reason: 'look_unfinished' as const })));
      breaks = breaks.filter((broken) => !moved.includes(broken));
      advice = advice.filter((broken) => !moved.includes(broken));
    }
    for (const broken of await guardedIn(repo, state, paths)) breaks.push({ ...broken, baseline: 0, moment: 'after' });
    return { changes, breaks, advice, paths: [...paths, ...gone], unchecked };
  }

  /**
   * Which uses, by `counterOf`, `files` held before the command of `record` and do not hold now. Every one where the
   * rules cannot tell what such a file held.
   */
  async function takenFrom(
    repo: R,
    record: Snapshot,
    state: State,
    files: readonly string[],
    texts: ReadonlyMap<string, string>,
    judge: (file: string, text: string | null | undefined) => Promise<FileFindings>,
  ): Promise<(counter: string) => boolean> {
    const taken = new Set<string>();
    for (const file of files) {
      const entry = Object.hasOwn(record, file) ? record[file] : undefined;
      if (entry === undefined || entry.hash === null) continue;
      let was = entry.breaks;
      if (was === null) {
        const { findings } = await judge(file, texts.get(entry.hash));
        if (findings === null) return () => true;
        was = countsOf(findings);
      }
      if (was.length === 0) continue;
      const { findings } = await judge(file, state.hashes.get(file) === null ? null : await textOf(repo, file));
      const now = tally(findings ?? []);
      for (const { rule, key, count } of was) {
        if (count > (now.get(counterOf(rule, key))?.count ?? 0)) taken.add(counterOf(rule, key));
      }
    }
    return (counter) => taken.has(counter);
  }

  /**
   * Whether a file that the look before the command did not reach may have given a use to another: it was changed, and
   * git does not have what it held. Of a record that is finished late, only what was noted after its command counts.
   */
  function mayComeFromUnreached(record: Snapshot, differing: readonly string[], texts: ReadonlyMap<string, string>): boolean {
    const changedThen = Object.hasOwn(record, LEFT)
      ? (file: string) => Object.hasOwn(record, leftKey(file))
      : (file: string) => differing.includes(file);
    return Object.keys(record).some((key) => {
      if (!key.startsWith(UNREACHED)) return false;
      const file = key.slice(UNREACHED.length);
      return changedThen(file) && !texts.has(record[file]?.hash ?? '');
    });
  }

  /** The files that are not as the record has them. */
  const differingIn = (record: Snapshot, state: State): string[] =>
    [...state.hashes]
      .filter(([file, hash]) => (Object.hasOwn(record, file) ? record[file]?.hash !== hash : hash !== null))
      .map(([file]) => file)
      .sort(order);

  const ranUnwatched = (due: readonly Due[]): boolean => due.some(({ snapshot }) => Object.hasOwn(snapshot, UNWATCHED));

  /**
   * Whether commands ran unwatched after the record of `commandId` was put. `due` is oldest first, and the session's note
   * is put anew at every unwatched event. The notes of single commands do not tell this.
   */
  const tooLate = (due: readonly Due[], commandId: string): boolean =>
    due.findLastIndex((each) => each.commandId === UNWATCHED) > due.findIndex((each) => each.commandId === commandId);

  /**
   * Notes in the record of the command that is looked at what its changed files are now. An older record that no look has
   * read the files for gets nothing: what differs by now may be somebody else's.
   */
  function noteLeft(ledger: Ledger, repo: R, session: string, due: readonly Due[], state: State, current: string): void {
    const own = due.find((each) => each.commandId === current);
    if (own === undefined || Object.hasOwn(own.snapshot, UNREAD) || Object.hasOwn(own.snapshot, LEFT)) return;
    if (!ledger.snapshotIds(repo.worktree, session, RAN).includes(current)) return;
    const left = differingIn(own.snapshot, state).map((file) => [leftKey(file), { hash: state.hashes.get(file) ?? null, breaks: null }] as const);
    ledger.putSnapshot(repo.worktree, session, current, { ...own.snapshot, ...Object.fromEntries(left), [LEFT]: MARK });
  }

  /**
   * Whether `file` was last changed before the command of `record` ended, and so by the command or before it. No for a
   * change that the file system's time may not tell from a later one, and where the clock has gone back past that end.
   */
  async function writtenBy(repo: R, record: Snapshot, file: string): Promise<boolean> {
    const ended = endOf(record);
    if (ended === undefined || times.now() < ended) return false;
    const at = await times.changedAt(repo.worktree, file);
    return at !== undefined && at < ended - FILE_TIME_SLACK_MS;
  }

  /**
   * What the commands of `due` changed and broke. `current` is the command that was just looked at, whose files are all
   * its own. Of an older one a file is counted where the current command changed it or the session left it since, and
   * else:
   * - where a look read the files after that command, only what is still as it was left;
   * - where none did, only what was last changed before the command ended (see `writtenBy`). Who wrote any other file is
   *   not known: it is held against nobody, and the rules are said to be unchecked, unless another record counts it. A
   *   use that such a file held before and does not hold now is not told as new elsewhere.
   * A record without the look before it gives nothing, and the changed files are then noted as the session's, so that
   * none is called another's. So does a note of `UNWATCHED`, and it says that a rule was not checked only where it is
   * the current command's own. Its files are added only once every record is done: added before an older one, a change
   * by somebody else would count against the session there. An older record with nothing noted of what its command left,
   * that commands ran unwatched after, counts nothing, and the rules are said to be unchecked.
   */
  async function finish(repo: R, ledger: Ledger, session: string, due: readonly Due[], state: State, expired: () => boolean, current?: string) {
    const known = ledger.knownFiles(repo.worktree, session);
    const paths = new Set<string>();
    const breaks: JudgedBreak[] = [];
    const advice: JudgedBreak[] = [];
    const unchecked: Unchecked[number][] = [];
    let changes: readonly FileChange[] = [];
    let unread = false;
    // The files of the records judged by time whose writer is not known to them.
    const unsure = new Set<string>();
    const off = ranUnwatched(due);
    // The current command first: what it changed is the session's own for the older records.
    const ordered = [...due].sort((a, b) => Number(b.commandId === current) - Number(a.commandId === current));
    for (const { commandId, snapshot } of ordered) {
      if (Object.hasOwn(snapshot, UNWATCHED)) {
        if (commandId === current) unread = true;
        continue;
      }
      if (Object.hasOwn(snapshot, UNREAD)) {
        unread = true;
        for (const file of state.dirty) paths.add(file);
        continue;
      }
      if (commandId !== current && !Object.hasOwn(snapshot, LEFT) && tooLate(due, commandId)) {
        unread = true;
        continue;
      }
      const narrowed = commandId !== current && Object.hasOwn(snapshot, LEFT);
      const timed = commandId !== current && !narrowed;
      const since = new Set<string>();
      if (commandId !== current) {
        for (const file of differingIn(snapshot, state)) {
          const hash = state.hashes.get(file) ?? null;
          const left = snapshot[leftKey(file)];
          if (paths.has(file) || (narrowed && left !== undefined && left.hash === hash)) since.add(file);
          else if (known.has(file) && known.get(file) === (await fingerprint(repo, file, hash))) since.add(file);
          else if (timed && (await writtenBy(repo, snapshot, file))) since.add(file);
          else if (timed && (isCodeFile(file) || mayBeProtected(file))) unsure.add(file);
        }
      }
      const found = await compare(repo, snapshot, state, (file) => commandId === current || since.has(file), timed, expired);
      if (commandId === current) changes = found.changes;
      for (const file of found.paths) paths.add(file);
      breaks.push(...found.breaks);
      advice.push(...found.advice);
      unchecked.push(...found.unchecked);
    }
    const unknown = [...unsure].filter((file) => !paths.has(file));
    if (unknown.length > 0) unread = true;
    if (unknown.some(mayBeProtected)) unchecked.push({ rule_id: PROTECTED_RULE_ID, reason: 'look_unfinished' });
    if (off) for (const file of state.dirty) paths.add(file);
    if (unread) unchecked.push(...(await notLooked(repo, null)));
    return { changes, breaks: eachOnce(breaks, identityOf), advice: eachOnce(advice, identityOf), paths, unchecked };
  }

  /** The records to finish, oldest first: of the command that was just looked at, and of those no look has finished. */
  const dueIn = (ledger: Ledger, repo: R, session: string, current?: string): readonly Due[] =>
    ledger.snapshots(repo.worktree, session, RAN, current);

  function drop(ledger: Ledger, repo: R, session: string, due: readonly Due[]): void {
    for (const { commandId } of due) ledger.takeSnapshot(repo.worktree, session, commandId);
  }

  /** The record of the files before a command, as far as a look gets. */
  async function lookBefore(repo: R, id: string, look: LookUnderWay): Promise<void> {
    // The record as far as the look got. It is there once the files are known.
    let record: Record<string, Snapshot[string]> | undefined;
    let failed: { readonly error: unknown } | undefined;
    try {
      await bounded(repo, async (at, expired) => {
        const started = clock.now();
        const state = await stateOf(at, []);
        if (expired()) return;
        // Whether a command was let go and has changed the file since: then what was read may be what it left.
        const changedByNow = async (file: string): Promise<boolean> =>
          look.released !== undefined && (await changedSince(at.worktree, file, look.released));
        const all = [...state.hashes.keys()];
        const late = new Set(look.released === undefined ? [] : (await Promise.all(all.map(changedByNow))).flatMap((is, i) => (is ? [all[i] as string] : [])));
        if (expired()) return;
        const made: Record<string, Snapshot[string]> = Object.fromEntries([...state.hashes].map(([file, hash]) => [file, { hash, breaks: null }]));
        const inGit = new Set(state.committed.values());
        const unread: string[] = [];
        for (const file of state.dirty) {
          if (late.has(file)) continue;
          const hash = state.hashes.get(file) ?? null;
          // A file that is gone and one that is no code hold nothing, so nothing of them is read.
          if (hash === null || !isCodeFile(file)) made[file] = { hash, breaks: [] };
          else {
            // Marked until it is judged. What git has, under this name or another, can be judged from there when it
            // is needed, so it is not judged now.
            made[unreachedKey(file)] = MARK;
            if (!inGit.has(hash)) unread.push(file);
          }
        }
        for (const file of state.slow) {
          const stamp = await stampNow(at, file);
          made[slowKey(file)] = { hash: (await changedByNow(file)) ? null : stamp, breaks: null };
        }
        for (const file of late) made[slowKey(file)] = { hash: null, breaks: null };
        record = made;
        for (const file of await inTurn(at, id, unread)) {
          if (expired() || clock.now() - started >= deadlineMs * (1 - WRITING_SHARE)) break;
          const text = await textOf(at, file);
          if (await changedByNow(file)) continue;
          const found = await findingsIn(at, file, text);
          if (expired()) break;
          // Null uses of a changed file: its content is not in git, so it is never counted.
          made[file] = {
            hash: state.hashes.get(file) ?? null,
            breaks: found.findings === null ? null : countsOf(found.findings),
            ...(found.unchecked.length === 0 ? {} : { unchecked: [...found.unchecked] }),
            ...(found.loaded === undefined ? {} : { loaded: [...found.loaded] }),
          };
          delete made[unreachedKey(file)];
        }
      });
    } catch (error) {
      failed = { error };
    }
    // Nothing waits from here on, so no command of the look is let go or ends in between.
    look.joinable = false;
    for (const commandId of look.commands.keys()) looks.delete(commandOf(repo, id, commandId));
    // Without the files, the note each command has is its record.
    if (record === undefined) {
      if (failed !== undefined) throw failed.error;
      return;
    }
    for (const [commandId, ledger] of look.commands) {
      // A note that another look has finished and taken meanwhile stays taken.
      if (!ledger.snapshotIds(repo.worktree, id, UNREAD).includes(commandId)) continue;
      const ended = look.ran.get(commandId);
      ledger.putSnapshot(repo.worktree, id, commandId, ended === undefined ? record : { ...record, [RAN]: ranAt(ended) });
    }
  }

  /** Waits for `look`, and `BEFORE_WAIT_MS` at most: then the command runs beside it. */
  async function letGo(look: LookUnderWay): Promise<void> {
    let cancel = (): void => undefined;
    const waited = new Promise<void>((resolve) => {
      cancel = clock.after(beforeWaitMs, () => {
        look.released ??= systemClock.now();
        look.joinable = false;
        resolve();
      });
    });
    try {
      await Promise.race([look.rest, waited]);
    } finally {
      cancel();
    }
  }

  /**
   * Waits for the records of the session's commands that have ended before the look before them has. Where there is
   * none, nothing waits, so that a look marks its own record before anything slow.
   */
  async function recordsOfEnded(scope: string, expired: () => boolean): Promise<void> {
    const due = underWay(scope).filter((look) => look.ran.size > 0);
    if (due.length === 0) return;
    await Promise.all(due.map((look) => look.rest.catch(() => undefined)));
    inTime(expired);
  }

  return {
    async before(repo, session, commandId) {
      const { session_id: id } = session;
      const ledger = await deps.ledgerOf();
      if (ledger === undefined) return { rest: Promise.resolve() };
      // The note first: it stays where the look never ends, and the look after the command then says so.
      ledger.putSnapshot(repo.worktree, id, commandId, { [UNREAD]: MARK });
      const scope = scopeOf(repo, id);
      let look = underWay(scope).find((each) => each.joinable);
      if (look === undefined) {
        look = { scope, commands: new Map([[commandId, ledger]]), ran: new Map(), released: undefined, joinable: true, rest: Promise.resolve() };
        look.rest = lookBefore(repo, id, look);
      } else look.commands.set(commandId, ledger);
      looks.set(commandOf(repo, id, commandId), look);
      await letGo(look);
      return { rest: look.rest };
    },

    after: (repo, session, commandId) => {
      // Before anything that waits: the nearest to when the command ended.
      const ended = times.now();
      return bounded(repo, async (repo, expired) => {
        const ledger = await deps.ledgerOf();
        if (ledger === undefined) return NOTHING;
        const { session_id: id } = session;
        const under = looks.get(commandOf(repo, id, commandId));
        if (under !== undefined) {
          // Marked before the wait, so that a look that does not finish leaves the note to be finished. A ledger that
          // keeps nothing of this event, as for one the agent sent itself, marks nothing.
          ledger.putSnapshot(repo.worktree, id, commandId, { [UNREAD]: MARK, [RAN]: ranAt(ended) });
          if (ledger.snapshotIds(repo.worktree, id, RAN).includes(commandId)) under.ran.set(commandId, ended);
        }
        await recordsOfEnded(scopeOf(repo, id), expired);
        // Marked before anything slow, so that a look that does not finish leaves the record to be finished.
        const found = dueIn(ledger, repo, id, commandId);
        const own = found.find((each) => each.commandId === commandId);
        // The end stays as the first event after the command told it.
        const marked = own === undefined ? [] : [{ commandId, snapshot: { ...own.snapshot, [RAN]: ranAt(endOf(own.snapshot) ?? ended) } }];
        for (const { snapshot } of marked) ledger.putSnapshot(repo.worktree, id, commandId, snapshot);
        // As the ledger gives them now, without reading them again: each lists every file of the tree. The marked one is
        // the newest.
        const due = [...found.filter((each) => each !== own), ...marked];
        const state = await stateOf(repo, due.flatMap(({ snapshot }) => filesOf(snapshot)));
        noteLeft(ledger, repo, id, due, state, commandId);
        const { changes, breaks, advice, paths, unchecked } = await finish(repo, ledger, id, due, state, expired, commandId);
        rememberChanged(repo, id, changes.map((change) => change.path));
        const mine = await noted(repo, state, [...paths]);
        if (expired()) return NOTHING;
        ledger.noteFiles(repo.worktree, id, mine);
        const open = await stillOpen(repo, ledger, id, state, 'after', expired);
        const elsewhere = await elsewhereIn(repo, ledger, id, state, paths, expired);
        if (!expired()) drop(ledger, repo, id, due);
        return { changes, breaks, advice, ...open, unchecked: onceEach([...unchecked, ...open.unchecked]), elsewhere };
      });
    },

    atStop: (repo, session) =>
      bounded(repo, async (repo, expired) => {
        const ledger = await deps.ledgerOf();
        if (ledger === undefined) return NOTHING;
        const { session_id: id } = session;
        await recordsOfEnded(scopeOf(repo, id), expired);
        const due = dueIn(ledger, repo, id);
        const state = await stateOf(repo, due.flatMap(({ snapshot }) => filesOf(snapshot)));
        const { breaks, paths, unchecked } = await finish(repo, ledger, id, due, state, expired);
        const mine = await noted(repo, state, [...paths]);
        if (expired()) return NOTHING;
        ledger.noteFiles(repo.worktree, id, mine);
        const found = await stillOpen(repo, ledger, id, state, 'stop', expired);
        const elsewhere = await elsewhereIn(repo, ledger, id, state, paths, expired);
        if (!expired()) drop(ledger, repo, id, due);
        const open = eachOnce([...breaks.map((broken) => ({ ...broken, moment: 'stop' as const })), ...found.open], identityOf);
        return { ...found, open, unchecked: onceEach([...unchecked, ...found.unchecked]), elsewhere };
      }),

    async unwatched(repo, session, commandId, moment) {
      const { session_id: id } = session;
      const ledger = await deps.ledgerOf();
      if (ledger === undefined) return;
      const found = ledger.snapshots(repo.worktree, id, UNWATCHED, commandId);
      const note = { [UNWATCHED]: MARK, [UNREAD]: MARK };
      if (moment === 'before') ledger.putSnapshot(repo.worktree, id, commandId, note);
      // Only a note is taken away: the record of a look made before the command stays.
      else if (found.some((each) => each.commandId === commandId && Object.hasOwn(each.snapshot, UNWATCHED))) {
        ledger.takeSnapshot(repo.worktree, id, commandId);
      }
      ledger.putSnapshot(repo.worktree, id, UNWATCHED, { ...note, [RAN]: MARK });
    },

    async letThrough(repo, session, files) {
      // A file changes between the start of this look's commands and that of the next one, which looks for itself.
      for (const look of underWay(scopeOf(repo, session.session_id))) look.joinable = false;
      rememberChanged(
        repo,
        session.session_id,
        files.map((file) => file.path),
      );
      const ledger = await deps.ledgerOf();
      ledger?.noteFiles(
        repo.worktree,
        session.session_id,
        files.map(({ path: file, text }) => ({ path: file, hash: text === null ? null : fingerprintOfText(text) })),
      );
    },
  };
}
