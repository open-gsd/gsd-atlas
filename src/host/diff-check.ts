/**
 * The diff check (D-27 to D-29 in 05-CONTEXT.md; ADR 31 decision 6, Proposed): what a command of the agent changed, told
 * apart from what others changed by looking just before it and just after it. It reads the working tree and the ledger,
 * changes and reverts nothing, and stores paths, hashes, rule ids, keys and counts, never source text.
 *
 * A session is held only to uses it added. A use is counted per rule and key, and over all files a command changed, so
 * that a move adds none. A file that matches HEAD after a command brings no break: what it holds is committed, so commit
 * and CI judge it, and HEAD may have moved because the command brought commits in.
 */
import { createHash } from 'node:crypto';

import { systemClock } from '../facts/index.ts';
import type { Clock } from '../facts/index.ts';
import type { JudgedBreak, Ledger, OpenBreak, Snapshot } from '../guide/index.ts';
import { isCodeFile } from '../rulebook/index.ts';
import type { FileChange } from '../rulebook/index.ts';
import type { SourceTree } from '../source-tree/index.ts';

/** How long one look at the working tree may take before the event goes on without it. */
export const DIFF_CHECK_DEADLINE_MS = 1_500;

export interface DiffRepo {
  readonly tree: SourceTree;
  readonly worktree: string;
}

interface InSession {
  readonly session_id: string;
}

/** What Stop asks: the session's breaks that are still there, and the files that are not its own. */
export interface StopResult {
  /** Breaks recorded open whose file still holds more uses than before the session added them. */
  readonly open: readonly JudgedBreak[];
  /** Breaks recorded open in a file the rules cannot read now. They stay recorded and hold nobody. */
  readonly unread: readonly OpenBreak[];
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
  /** Records the files as they are now, under the command's id. Over the deadline it records nothing and rejects. */
  before(repo: R, session: InSession, commandId: string): Promise<void>;
  /** What changed since `before`, taking its record. Without one, nothing is held against the session. */
  after(repo: R, session: InSession, commandId: string): Promise<DiffResult>;
  atStop(repo: R, session: InSession): Promise<StopResult>;
  /** Notes what an edit that was let through is about to leave, so that it counts as the session's own. No git runs. */
  letThrough(repo: R, session: InSession, files: readonly LeftFile[]): Promise<void>;
}

export interface DiffCheckDeps<R extends DiffRepo> {
  sourceTree(repo: R): SourceTree;
  ledgerOf(): Promise<Ledger | undefined>;
  /**
   * Every use in `content` that a rule would block, one entry for each use. Null: the rules could not read the file, so
   * nothing is known of it.
   */
  findingsOf(repo: R, path: string, content: string): Promise<readonly JudgedBreak[] | null>;
  readonly clock?: Pick<Clock, 'after'>;
  readonly deadlineMs?: number;
}

type Counts = NonNullable<Snapshot[string]['breaks']>;

/** The files at one moment. */
interface State {
  /** The blob id of each file's content, null for one that is gone. Ignored and excluded files are not in it. */
  readonly hashes: ReadonlyMap<string, string | null>;
  /** The paths that differ from HEAD of the worktree. */
  readonly dirty: readonly string[];
}

const NOTHING: DiffResult = { changes: [], breaks: [], open: [], unread: [], elsewhere: [] };

const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const fingerprintOfText = (text: string): string => createHash('sha256').update(text).digest('hex');
const counterOf = (rule: string, key: string | undefined): string => `${rule}\n${key ?? ''}`;

/** The uses of each rule and key, with one of the findings that says what it is. */
function tally(findings: readonly JudgedBreak[]): Map<string, { readonly finding: JudgedBreak; count: number }> {
  const counted = new Map<string, { readonly finding: JudgedBreak; count: number }>();
  for (const finding of findings) {
    const counter = counterOf(finding.rule.id, finding.key);
    const known = counted.get(counter);
    if (known === undefined) counted.set(counter, { finding, count: 1 });
    else known.count += 1;
  }
  return counted;
}

const countsOf = (findings: readonly JudgedBreak[]): Counts =>
  [...tally(findings).values()].map(({ finding, count }) => ({ rule: finding.rule.id, key: finding.key ?? '', count }));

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
    return { hashes, dirty: dirty.sort(order) };
  }

  async function textOf(repo: R, file: string): Promise<string | undefined> {
    const read = await deps.sourceTree(repo).readText(repo.worktree, file);
    return read.kind === 'ok' ? read.text : undefined;
  }

  /** What `findingsOf` says of a text. A deleted file and a file that is no code hold nothing. */
  async function findingsIn(repo: R, file: string, text: string | null | undefined): Promise<readonly JudgedBreak[] | null> {
    if (!isCodeFile(file) || text === null) return [];
    return text === undefined ? null : deps.findingsOf(repo, file, text);
  }

  /** What tells one text of a file from another across events: its own hash, which needs no git. */
  async function fingerprint(repo: R, file: string, hash: string | null): Promise<string | null> {
    if (hash === null) return null;
    const text = await textOf(repo, file);
    return text === undefined ? `blob:${hash}` : fingerprintOfText(text);
  }

  const noted = (repo: R, state: State, files: readonly string[]) =>
    Promise.all(files.map(async (file) => ({ path: file, hash: await fingerprint(repo, file, state.hashes.get(file) ?? null) })));

  /** The session's open breaks, parted into those still there and those in a file that cannot be read now. */
  async function stillOpen(repo: R, ledger: Ledger, session: string, moment: 'after' | 'stop'): Promise<Pick<DiffResult, 'open' | 'unread'>> {
    const open: JudgedBreak[] = [];
    const unread: OpenBreak[] = [];
    const files = new Map<string, Promise<readonly JudgedBreak[] | null>>();
    const readNow = async (file: string): Promise<readonly JudgedBreak[] | null> => {
      const read = await deps.sourceTree(repo).readText(repo.worktree, file);
      return read.kind === 'missing' ? [] : findingsIn(repo, file, read.kind === 'ok' ? read.text : undefined);
    };
    for (const broken of ledger.openBreaks(repo.worktree, session)) {
      let findings = files.get(broken.target);
      if (findings === undefined) files.set(broken.target, (findings = readNow(broken.target)));
      const found = await findings;
      if (found === null) {
        unread.push(broken);
        continue;
      }
      const now = tally(found).get(counterOf(broken.rule, broken.key));
      const baseline = broken.baseline ?? 0;
      if (now !== undefined && now.count > baseline) open.push({ ...now.finding, baseline, moment });
    }
    return { open, unread };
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
  async function committedTexts(repo: R, record: Snapshot, files: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const wanted = files.flatMap((file) => {
      const entry = Object.hasOwn(record, file) ? record[file] : undefined;
      return entry?.breaks === null && entry.hash !== null ? [entry.hash] : [];
    });
    if (wanted.length === 0) return new Map();
    const { blobs } = await deps.sourceTree(repo).readBlobs([...new Set(wanted)]);
    const decoder = new TextDecoder();
    return new Map([...blobs].flatMap(([id, bytes]) => (bytes === null ? [] : [[id, decoder.decode(bytes)]])));
  }

  /** What changed against the record, and the uses that were added. */
  async function compare(repo: R, record: Snapshot, state: State): Promise<Pick<DiffResult, 'changes' | 'breaks'> & { readonly paths: readonly string[] }> {
    const entryOf = (file: string) => (Object.hasOwn(record, file) ? record[file] : undefined);
    const paths = [...state.hashes]
      .filter(([file, hash]) => {
        const entry = entryOf(file);
        return entry === undefined ? hash !== null : entry.hash !== hash;
      })
      .map(([file]) => file)
      .sort(order);
    const texts = await committedTexts(repo, record, paths);
    const dirty = new Set(state.dirty);
    const changes: FileChange[] = [];
    const counted: { readonly was: Counts; readonly is: ReturnType<typeof tally> }[] = [];
    for (const file of paths) {
      const entry = entryOf(file);
      const clean = entry?.breaks === null && entry.hash !== null ? texts.get(entry.hash) : undefined;
      const after = state.hashes.get(file) === null ? null : await textOf(repo, file);
      changes.push({ path: file, before: clean ?? null, after: after ?? null });
      if (!dirty.has(file)) continue;
      let was: Counts | null;
      if (entry === undefined || entry.hash === null) was = [];
      else if (entry.breaks !== null) was = entry.breaks;
      else {
        const found = await findingsIn(repo, file, clean);
        was = found === null ? null : countsOf(found);
      }
      const is = await findingsIn(repo, file, after);
      if (was !== null && is !== null) counted.push({ was, is: tally(is) });
    }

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
        if (grown > 0 && count > had) breaks.push({ ...finding, baseline: Math.max(had, count - grown), moment: 'after' });
      }
    }
    return { changes, breaks, paths };
  }

  return {
    before: (repo, session, commandId) =>
      bounded(async (expired) => {
        const ledger = await deps.ledgerOf();
        if (ledger === undefined) return;
        const state = await stateOf(repo, []);
        const record: Snapshot = Object.fromEntries([...state.hashes].map(([file, hash]) => [file, { hash, breaks: null }]));
        for (const file of state.dirty) {
          const hash = state.hashes.get(file) ?? null;
          const found = await findingsIn(repo, file, hash === null ? null : await textOf(repo, file));
          // Null uses of a changed file: its content is not in git, so it is never counted.
          record[file] = { hash, breaks: found === null ? null : countsOf(found) };
        }
        if (!expired()) ledger.putSnapshot(repo.worktree, session.session_id, commandId, record);
      }),

    after: (repo, session, commandId) =>
      bounded(async (expired) => {
        const ledger = await deps.ledgerOf();
        if (ledger === undefined) return NOTHING;
        const record = ledger.takeSnapshot(repo.worktree, session.session_id, commandId);
        const state = await stateOf(repo, record === undefined ? [] : Object.keys(record));
        const { changes, breaks, paths } = record === undefined ? { ...NOTHING, paths: [] } : await compare(repo, record, state);
        const own = await noted(repo, state, paths);
        if (expired()) return NOTHING;
        ledger.noteFiles(repo.worktree, session.session_id, own);
        const open = await stillOpen(repo, ledger, session.session_id, 'after');
        const elsewhere = await elsewhereIn(repo, ledger, session.session_id, state, new Set(paths), expired);
        return { changes, breaks, ...open, elsewhere };
      }),

    atStop: (repo, session) =>
      bounded(async (expired) => {
        const ledger = await deps.ledgerOf();
        if (ledger === undefined) return NOTHING;
        const state = await stateOf(repo, []);
        const open = await stillOpen(repo, ledger, session.session_id, 'stop');
        const elsewhere = await elsewhereIn(repo, ledger, session.session_id, state, new Set(), expired);
        return { ...open, elsewhere };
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
