/**
 * The diff check (D-27 to D-29 in 05-CONTEXT.md; ADR 31 decision 6, Proposed): what a command of the agent changed, told
 * apart from what others changed by looking just before it and just after it. It reads the working tree and the ledger,
 * changes and reverts nothing, and stores paths, hashes, rule ids, keys and counts, never source text.
 *
 * A session is held only to uses it added. A use is counted per rule and key, and over all files a command changed, so
 * that a move adds none. A file that matches HEAD after a command brings no break: what it holds is committed, so commit
 * and CI judge it, and HEAD may have moved because the command brought commits in.
 *
 * What the rules could not tell is asked per rule: a use is not counted where a count that was recorded before the command
 * is of a rule that was not loaded, or of a source of facts that was missing. So a use of a rule that was not loaded
 * before, in a file that was already changed before the command and that the command changes again, is not counted.
 *
 * A look that does not finish, at its deadline or by a fault, loses nothing. One before a command leaves a note, so
 * that the look after it says the rules were not checked and calls no file another's. One after a command keeps the
 * record, which the next look or Stop finishes: only files still as the command left them, or as the session itself
 * left them since, are counted then.
 *
 * The protected files are not counted: any change of one that the command leaves differing from HEAD is a break. A file
 * Atlas wrote because a person asked is not the command's (plan 05-29).
 */
import { createHash } from 'node:crypto';

import { systemClock } from '../facts/index.ts';
import type { Clock } from '../facts/index.ts';
import type { Judged, JudgedBreak, Ledger, OpenBreak, Snapshot } from '../guide/index.ts';
import { isCodeFile, PROFILE_CONCEPT_PATH, PROTECTED_RULE_ID, protectedFindings } from '../rulebook/index.ts';
import type { FileChange, Finding } from '../rulebook/index.ts';
import type { SourceTree } from '../source-tree/index.ts';
import { writtenForPerson } from './person-writes.ts';

/** How long one look at the working tree may take before the event goes on without it. */
export const DIFF_CHECK_DEADLINE_MS = 1_500;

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
}

/** A file as a tool call leaves it; a null text is one that is deleted or moved away. */
export interface LeftFile {
  readonly path: string;
  readonly text: string | null;
}

export interface DiffCheck<R extends DiffRepo> {
  /** Records the files as they are now, under the command's id. Over the deadline it notes that alone, and rejects. */
  before(repo: R, session: InSession, commandId: string): Promise<void>;
  /**
   * What changed since `before`, taking its record once that is worked out. Without one, nothing is held against the
   * session.
   */
  after(repo: R, session: InSession, commandId: string): Promise<DiffResult>;
  atStop(repo: R, session: InSession): Promise<StopResult>;
  /** Notes what an edit that was let through is about to leave, so that it counts as the session's own. No git runs. */
  letThrough(repo: R, session: InSession, files: readonly LeftFile[]): Promise<void>;
}

/**
 * A use as it is counted. `advice_only`: it is counted like any other and never told as a break, as a global that
 * browsers have too is in a file that loads no Node module (D-54).
 */
export type FoundUse = JudgedBreak & { readonly advice_only?: true };

/**
 * Every use in a text that a rule would block, and every one that only advises in such a file, one entry for each use,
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

export interface DiffCheckDeps<R extends DiffRepo> {
  sourceTree(repo: R): SourceTree;
  ledgerOf(): Promise<Ledger | undefined>;
  /** What the rules say of one text; see `FileFindings`. */
  findingsOf(repo: R, path: string | null, content: string | null): Promise<FileFindings>;
  readonly clock?: Pick<Clock, 'after'>;
  readonly deadlineMs?: number;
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
}

const NOTHING: DiffResult = { changes: [], breaks: [], open: [], unread: [], resolved: [], unchecked: [], elsewhere: [] };

/** Keys of a record that name no file: a path from the worktree root never starts with `/`. */
const MARK: Snapshot[string] = { hash: null, breaks: null };
/** The look before the command did not finish: the record says nothing of the files. */
const UNREAD = '/unread';
/** The command has run, and no look has finished the record yet. */
const RAN = '/ran';
/** A look read the files after the command; `/left/<path>` holds what each changed one was then. */
const LEFT = '/left';
const leftKey = (file: string): string => `${LEFT}/${file}`;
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
  const deadlineMs = deps.deadlineMs ?? DIFF_CHECK_DEADLINE_MS;

  /** `work`, or a rejection at the deadline. `expired` tells the work that nothing it finds may be written any more. */
  async function bounded<T>(work: (expired: () => boolean) => Promise<T>): Promise<T> {
    let expired = false;
    let cancel = (): void => undefined;
    const late = new Promise<never>((_resolve, reject) => {
      cancel = clock.after(deadlineMs, () => {
        expired = true;
        reject(new Error('the diff check passed its deadline'));
      });
    });
    try {
      return await Promise.race([work(() => expired), late]);
    } finally {
      cancel();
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
    const unlisted = [...new Set([...committed.keys(), ...remembered])].filter((file) => !snapshot.files.has(file));
    if (unlisted.length > 0) {
      const { files: present } = await tree.hashPaths(repo.worktree, unlisted);
      // A path that is on disk and not listed is left out on purpose: it is not looked at.
      for (const file of unlisted) if (!present.has(file)) hashes.set(file, null);
    }
    const dirty = [...hashes].filter(([file, hash]) => (committed.get(file) ?? null) !== hash).map(([file]) => file);
    return { hashes, dirty: dirty.sort(order), committed };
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

  /** What changed against the record, and the uses that were added. */
  async function compare(
    repo: R,
    record: Snapshot,
    state: State,
    counts: (file: string) => boolean,
  ): Promise<Pick<DiffResult, 'changes' | 'breaks' | 'unchecked'> & { readonly paths: readonly string[] }> {
    const entryOf = (file: string) => (Object.hasOwn(record, file) ? record[file] : undefined);
    const differing = differingIn(record, state).filter(counts);
    const unchecked: Unchecked[number][] = [];
    const texts = await committedTexts(repo, record, differing);
    const dirty = new Set(state.dirty);
    const paths: string[] = [];
    const changes: FileChange[] = [];
    const looked: { readonly was: Counts; readonly is: FileFindings & { readonly findings: readonly FoundUse[] }; readonly looks: readonly Look[] }[] = [];
    let decides: FileFindings['decides'];
    // What was not counted before the command in a file that it changed: a use may have moved from there to another.
    const movable: Look[] = [];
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
      if (!dirty.has(file)) continue;
      let was: Counts | null;
      // A use that the rules could not tell of in either text is not counted: what the file had or has of it is not known.
      // A text that is judged now, a clean file's or none at all, is unknown only as the rules are today.
      let earlier: Look = { unchecked: entry?.unchecked, loaded: entry?.loaded };
      if (entry === undefined || entry.hash === null) was = [];
      else if (entry.breaks !== null) was = entry.breaks;
      else {
        const found = await findingsIn(repo, file, clean);
        was = found.findings === null ? null : countsOf(found.findings);
        earlier = found;
        decides ??= found.decides;
      }
      const is = await findingsIn(repo, file, after);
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
    const breaks: JudgedBreak[] = [];
    for (const { was, is } of counted) {
      const held = new Map(was.map(({ rule, key, count }) => [counterOf(rule, key), count]));
      for (const [counter, { finding, count }] of is) {
        const grown = (now.get(counter) ?? 0) - (before.get(counter) ?? 0);
        const had = held.get(counter) ?? 0;
        // A use that moved in from another file of the command is not one it added.
        if (grown > 0 && count > had && finding.advice_only !== true) {
          breaks.push({ ...finding, baseline: Math.max(had, count - grown), moment: 'after' });
        }
      }
    }
    for (const broken of await guardedIn(repo, state, paths)) breaks.push({ ...broken, baseline: 0, moment: 'after' });
    return { changes, breaks, paths, unchecked };
  }

  /** The files that are not as the record has them. */
  const differingIn = (record: Snapshot, state: State): string[] =>
    [...state.hashes]
      .filter(([file, hash]) => (Object.hasOwn(record, file) ? record[file]?.hash !== hash : hash !== null))
      .map(([file]) => file)
      .sort(order);

  /** Notes in each record what its changed files are now, the first time a look reads the files after its command. */
  function noteLeft(ledger: Ledger, repo: R, session: string, due: readonly Due[], state: State): void {
    const kept = new Set(ledger.snapshots(repo.worktree, session, RAN).map((each) => each.commandId));
    for (const { commandId, snapshot } of due) {
      if (!kept.has(commandId) || Object.hasOwn(snapshot, UNREAD) || Object.hasOwn(snapshot, LEFT)) continue;
      const left = differingIn(snapshot, state).map((file) => [leftKey(file), { hash: state.hashes.get(file) ?? null, breaks: null }] as const);
      ledger.putSnapshot(repo.worktree, session, commandId, { ...snapshot, ...Object.fromEntries(left), [LEFT]: MARK });
    }
  }

  /**
   * What the commands of `due` changed and broke. `current` is the command that was just looked at, whose files are all
   * its own; of an older one only what is still as it was left, or as the session left it since, is counted. A record
   * without the look before it gives nothing, and the changed files are then noted as the session's, so that none is
   * called another's.
   */
  async function finish(repo: R, ledger: Ledger, session: string, due: readonly Due[], state: State, current?: string) {
    const known = ledger.knownFiles(repo.worktree, session);
    const paths = new Set<string>();
    const breaks: JudgedBreak[] = [];
    const unchecked: Unchecked[number][] = [];
    let changes: readonly FileChange[] = [];
    let unread = false;
    // The current command first: what it changed is the session's own for the older records.
    const ordered = [...due].sort((a, b) => Number(b.commandId === current) - Number(a.commandId === current));
    for (const { commandId, snapshot } of ordered) {
      if (Object.hasOwn(snapshot, UNREAD)) {
        unread = true;
        for (const file of state.dirty) paths.add(file);
        continue;
      }
      const narrowed = commandId !== current && Object.hasOwn(snapshot, LEFT);
      const since = new Set<string>();
      if (narrowed) {
        for (const file of differingIn(snapshot, state)) {
          const hash = state.hashes.get(file) ?? null;
          const left = snapshot[leftKey(file)];
          if (paths.has(file) || (left !== undefined && left.hash === hash)) since.add(file);
          else if (known.has(file) && known.get(file) === (await fingerprint(repo, file, hash))) since.add(file);
        }
      }
      const found = await compare(repo, snapshot, state, (file) => !narrowed || since.has(file));
      if (commandId === current) changes = found.changes;
      for (const file of found.paths) paths.add(file);
      breaks.push(...found.breaks);
      unchecked.push(...found.unchecked);
    }
    if (unread) unchecked.push(...(await notLooked(repo, null)));
    return { changes, breaks: eachOnce(breaks, identityOf), paths, unchecked };
  }

  /** The records to finish: of the command that was just looked at, and of those no look has finished. */
  const dueIn = (ledger: Ledger, repo: R, session: string, current?: string): readonly Due[] =>
    ledger.snapshots(repo.worktree, session, RAN, current);

  function drop(ledger: Ledger, repo: R, session: string, due: readonly Due[]): void {
    for (const { commandId } of due) ledger.takeSnapshot(repo.worktree, session, commandId);
  }

  return {
    async before(repo, session, commandId) {
      try {
        await bounded(async (expired) => {
          const ledger = await deps.ledgerOf();
          if (ledger === undefined) return;
          const state = await stateOf(repo, []);
          const record: Snapshot = Object.fromEntries([...state.hashes].map(([file, hash]) => [file, { hash, breaks: null }]));
          for (const file of state.dirty) {
            const hash = state.hashes.get(file) ?? null;
            const found = await findingsIn(repo, file, hash === null ? null : await textOf(repo, file));
            // Null uses of a changed file: its content is not in git, so it is never counted.
            record[file] = {
              hash,
              breaks: found.findings === null ? null : countsOf(found.findings),
              ...(found.unchecked.length === 0 ? {} : { unchecked: [...found.unchecked] }),
              ...(found.loaded === undefined ? {} : { loaded: [...found.loaded] }),
            };
          }
          if (!expired()) ledger.putSnapshot(repo.worktree, session.session_id, commandId, record);
        });
      } catch (error) {
        const ledger = await deps.ledgerOf();
        ledger?.putSnapshot(repo.worktree, session.session_id, commandId, { [UNREAD]: MARK });
        throw error;
      }
    },

    after: (repo, session, commandId) =>
      bounded(async (expired) => {
        const ledger = await deps.ledgerOf();
        if (ledger === undefined) return NOTHING;
        const { session_id: id } = session;
        // Marked before anything slow, so that a look that does not finish leaves the record to be finished.
        const own = ledger.snapshots(repo.worktree, id, RAN, commandId).find((each) => each.commandId === commandId);
        if (own !== undefined) ledger.putSnapshot(repo.worktree, id, commandId, { ...own.snapshot, [RAN]: MARK });
        const due = dueIn(ledger, repo, id, commandId);
        const state = await stateOf(repo, due.flatMap(({ snapshot }) => filesOf(snapshot)));
        noteLeft(ledger, repo, id, due, state);
        const { changes, breaks, paths, unchecked } = await finish(repo, ledger, id, due, state, commandId);
        const mine = await noted(repo, state, [...paths]);
        if (expired()) return NOTHING;
        ledger.noteFiles(repo.worktree, id, mine);
        const open = await stillOpen(repo, ledger, id, state, 'after');
        const elsewhere = await elsewhereIn(repo, ledger, id, state, paths, expired);
        if (!expired()) drop(ledger, repo, id, due);
        return { changes, breaks, ...open, unchecked: onceEach([...unchecked, ...open.unchecked]), elsewhere };
      }),

    atStop: (repo, session) =>
      bounded(async (expired) => {
        const ledger = await deps.ledgerOf();
        if (ledger === undefined) return NOTHING;
        const { session_id: id } = session;
        const due = dueIn(ledger, repo, id);
        const state = await stateOf(repo, due.flatMap(({ snapshot }) => filesOf(snapshot)));
        const { breaks, paths, unchecked } = await finish(repo, ledger, id, due, state);
        const mine = await noted(repo, state, [...paths]);
        if (expired()) return NOTHING;
        ledger.noteFiles(repo.worktree, id, mine);
        const found = await stillOpen(repo, ledger, id, state, 'stop');
        const elsewhere = await elsewhereIn(repo, ledger, id, state, paths, expired);
        if (!expired()) drop(ledger, repo, id, due);
        const open = eachOnce([...breaks.map((broken) => ({ ...broken, moment: 'stop' as const })), ...found.open], identityOf);
        return { ...found, open, unchecked: onceEach([...unchecked, ...found.unchecked]), elsewhere };
      }),

    async letThrough(repo, session, files) {
      const ledger = await deps.ledgerOf();
      ledger?.noteFiles(
        repo.worktree,
        session.session_id,
        files.map(({ path: file, text }) => ({ path: file, hash: text === null ? null : fingerprintOfText(text) })),
      );
    },
  };
}
