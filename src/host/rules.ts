/**
 * Every rule that applies to a repository, and every source of rules that failed (RULE-02, RULE-04, RULE-16; D-24, D-35).
 *
 * A repository's rules are read twice: as they stand in its worktree and as its commit holds them, and the version in
 * force is the one a person approved. The shared folder, which only the person's settings name, has no committed version.
 * Both are kept in memory. A file is read again when its path, size or time of change differs, and git is asked again
 * only when the files that say what HEAD is have changed, so that judging an edit starts no process. The catalog gets a
 * copy of the rules of each scope, written only when it differs. No sync deletes the rule of a source that vanished or
 * can not be read: its row is marked stale.
 *
 * The exceptions a judgement asked a person to review are kept in the session ledger too, so that a restart of the host
 * does not lose them. Only the host's own view of a worktree reads or writes that list, and a change of the rules empties
 * it.
 *
 * A person changes a repository's rules through two request kinds (RULE-11 to RULE-13; D-15, D-20, D-25): a preview,
 * which writes nothing and is open to everyone, and an apply, which only origin `cli` may send. The Rulebook does the
 * writing; this gives it the files, the rules in force and, for an allowed use, the fact the use rests on.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { openCatalog } from '../fact-store/index.ts';
import type { Catalog, RuleRow, RuleScope } from '../fact-store/index.ts';
import { diagnostic, failEnvelope, okEnvelope } from '../facts/index.ts';
import type { Envelope, Request } from '../facts/index.ts';
import type { Ledger } from '../guide/index.ts';
import { ERROR_SCHEMA, errorEnvelope } from '../query/index.ts';
import {
  applyChangeSet,
  applyPrecedence,
  approvalOf,
  BUILTIN_FAMILIES,
  BUNDLE_MAX_ENTRIES,
  BUNDLE_MAX_LEVELS,
  CONCEPT_MAX_BYTES,
  conceptHash,
  createFolderReader,
  createRepositoryWriter,
  createTextsReader,
  factHash,
  foldKey,
  inForce,
  judge,
  loadBundle,
  previewApply,
  PROJECT_PLATFORM,
  withTypeFacts,
} from '../rulebook/index.ts';
import type { ActiveRule, ApiUse, ApplyRefusal, ApplyRefusalReason, ApplyRequest, Bundle, BundleProblem, BundleReader, PreviewInput, ProfileReading, RuleSet } from '../rulebook/index.ts';
import type { SourceTree } from '../source-tree/index.ts';
import type { FactsKeeper } from './facts.ts';
import { atHead, stampOf } from './head.ts';
import type { AtHead } from './head.ts';
import { notingWriter } from './person-writes.ts';
import { projectFs } from './profile.ts';
import { firstProblem, short } from './route.ts';
import type { Resolved, Selection } from './route.ts';
import { factsFrom } from './rulebook.ts';
import type { RequestContext } from './types.ts';
import { familyOf } from './verdict-metrics.ts';
import type { VerdictMetrics } from './verdict-metrics.ts';

/** A source of rules that failed, by the name of the source: `repo`, `shared` or `catalog`. */
export interface SourceFailure {
  readonly source: string;
  readonly reason: string;
}

/** What one bundle holds and what of it waits for a person. Paths are repo-relative, or below the shared folder. */
export interface BundleReport {
  readonly rules: number;
  readonly exceptions: number;
  readonly lowerings: number;
  readonly drafts: readonly string[];
  readonly unreadable: readonly { readonly path: string; readonly problem: BundleProblem }[];
  /** Approved exceptions whose last day has passed, as `repo/<id>` or `shared/<id>`. */
  readonly ended: readonly string[];
  /** Exceptions a judgement found to name a fact that changed. */
  readonly review: readonly string[];
  /** Files with a change that waits for approval while the committed version applies. */
  readonly pending: readonly string[];
}

export interface HostRuleSet {
  readonly set: RuleSet;
  readonly bundle: { readonly repository: BundleReport; readonly shared: BundleReport | null };
  /** Sorted by the name of the source. */
  readonly failures: readonly SourceFailure[];
}

export interface RuleSets {
  /** The rules in force, with the catalog's copy brought up to date. It never rejects for what a source holds. */
  forRepository(repo: Resolved): Promise<HostRuleSet>;
  /** The same answer, writing nothing. */
  read(repo: Resolved): Promise<HostRuleSet>;
  failures(repo: Resolved): Promise<readonly SourceFailure[]>;
  /** Keep the exceptions a judgement asked a person to look at, until the rules of the repository change. */
  reviewed(repo: Resolved, exceptions: readonly string[]): void;
  /** A view for one check with another shared folder. It writes nothing to the catalog. */
  withShared(dir: string): Pick<RuleSets, 'forRepository'>;
  /**
   * A view for one check of a diff: `committed` is the commit whose versions count as approved, in place of HEAD, and
   * `sharedDir` the shared folder, in place of the one the person named. It writes nothing to the catalog.
   */
  viewOf(options: { readonly committed?: string; readonly sharedDir?: string }): Pick<RuleSets, 'forRepository'>;
  /** The catalog the copy goes into, and the clock these sets go by: writing a rule file needs both too. */
  readonly catalogFile: string;
  now(): number;
  /** The folder of shared rules the person's settings name: its files are not an agent's to write. */
  readonly sharedDir?: string | undefined;
  close(): Promise<void>;
}

/** Where the exceptions to review are kept across a restart of the host. */
export type ReviewStore = Pick<Ledger, 'exceptionReviews' | 'setExceptionReviews'>;

export interface RuleSetsOptions {
  readonly catalog: { readonly file: string; readonly open?: (options: { readonly file: string }) => Promise<Catalog> };
  /** The absolute folder the person's settings name. */
  readonly sharedDir?: string | undefined;
  /** The person's settings were ignored, so it is not known whether they name a shared folder. */
  readonly configIgnored: boolean;
  readonly clock: { now(): number };
  /** Absent, or no store: the exceptions to review are kept in memory only. */
  readonly reviews?: () => Promise<ReviewStore | undefined>;
  /** Test seam. */
  readonly readerFor?: (dir: string) => BundleReader;
}

/** How many worktrees are kept in memory: one host serves several. */
const KEPT_WORKTREES = 64;
/** Where the repository's bundle is, and where its drafts are. */
const ROOT = 'okf';
const DRAFTS = 'okf/atlas/drafts/';

const EMPTY: Bundle = { rules: [], exceptions: [], lowerings: [], checklists: [], drafts: [], unreadable: [], ignored_keys: [], other_okf: 0 };

/** A folder of the disk as it was last read, and what tells that it is still that. */
interface Folder {
  readonly stamp: string;
  readonly bundle: Bundle;
}

/** The bundle of one commit, and what tells that HEAD still names it. */
type Committed = AtHead<Bundle>;

interface Kept {
  folder?: Folder;
  committed?: Committed;
  seen?: string;
  readonly review: Set<string>;
  /** Writes `review` to its store, when it grew or an earlier write failed. Absent until the store was read for `seen`. */
  save?: ((grown: boolean) => void) | undefined;
}

/** What one scope of the catalog should hold. `whole` says that the source could be read completely. */
interface Copy {
  readonly scope: RuleScope;
  readonly whole: boolean;
  readonly rows: readonly RuleRow[];
}

interface Loaded {
  readonly found: HostRuleSet;
  readonly copies: readonly Copy[];
}

interface Shared {
  readonly dir: string | undefined;
  readonly configIgnored: boolean;
}

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const bySource = (a: SourceFailure, b: SourceFailure): number => byCodeUnit(a.source, b.source);
const ignore = (): void => {};

const isAbsent = (error: unknown): boolean => {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'ENOTDIR';
};

/**
 * The bundle of a folder on disk, read again only when a concept file of it was added, changed or removed. `prefix` is
 * put before the folder's own paths.
 */
async function readFolder(
  dir: string,
  from: { readonly prefix: string; readonly adapter: 'repository' | 'shared'; readonly root: string },
  kept: Folder | undefined,
  readerFor: (dir: string) => BundleReader,
): Promise<Folder> {
  const reader = readerFor(dir);
  const listing = await reader.list();
  const stamp =
    'missing' in listing
      ? 'missing'
      : JSON.stringify([listing.truncated, listing.paths.filter((name) => /\.md$/i.test(name)).map((name) => [name, stampOf(path.join(dir, ...name.split('/')))])]);
  if (kept?.stamp === stamp) return kept;
  const { prefix, adapter, root } = from;
  const listed: BundleReader = {
    list: () => Promise.resolve('missing' in listing ? listing : { paths: listing.paths.map((name) => `${prefix}${name}`), truncated: listing.truncated }),
    readText: (name) => reader.readText(name.slice(prefix.length)),
  };
  return { stamp, bundle: await loadBundle({ reader: listed, adapter, root }) };
}

/** The repository's `okf` folder as it stands. A link there, or anything that is no folder, is not followed. */
async function repositoryFolder(worktree: string, kept: Folder | undefined, readerFor: (dir: string) => BundleReader): Promise<Folder> {
  const dir = path.join(worktree, ROOT);
  const refused: Folder = { stamp: 'refused', bundle: { ...EMPTY, unreadable: [{ path: ROOT, problem: 'refused' }] } };
  try {
    if (!fs.lstatSync(dir).isDirectory()) return refused;
  } catch (error) {
    return isAbsent(error) ? { stamp: 'absent', bundle: EMPTY } : refused;
  }
  return readFolder(dir, { prefix: `${ROOT}/`, adapter: 'repository', root: ROOT }, kept, readerFor);
}

const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

/** The bundle a commit holds, within the limits of the folder reader. Links and submodules are no files of a tree. */
async function commitBundle(tree: SourceTree, commit: string): Promise<Bundle> {
  const paths = (await tree.listTree(commit)).entries
    .map((entry) => entry.path)
    .filter((name) => name.startsWith(`${ROOT}/`) && /\.md$/i.test(name) && name.split('/').length - 1 <= BUNDLE_MAX_LEVELS)
    .slice(0, BUNDLE_MAX_ENTRIES);
  if (paths.length === 0) return EMPTY;
  const { blobs } = await tree.readMany(commit, paths, { maxBlobBytes: CONCEPT_MAX_BYTES });
  const texts = new Map<string, string>();
  for (const [name, bytes] of blobs) if (bytes !== null) texts.set(name, decoder.decode(bytes));
  return loadBundle({ reader: createTextsReader(texts), adapter: 'repository', root: ROOT });
}

/** The bundle of a commit a check compares with, read anew: HEAD's cache is left as it is. */
async function committedAt(tree: SourceTree, commit: string): Promise<Committed> {
  try {
    return { stamp: undefined, head: commit, value: await commitBundle(tree, commit), failed: false };
  } catch {
    return { stamp: undefined, head: commit, value: EMPTY, failed: true };
  }
}

type Versioned = Bundle['rules'][number] | Bundle['exceptions'][number] | Bundle['lowerings'][number];

/** The version in force of each concept of either side, by id, and the files whose change waits. */
function versions<T extends Versioned>(current: readonly T[], committed: readonly T[]): { readonly held: readonly { readonly concept: T; readonly approved: boolean }[]; readonly pending: readonly string[] } {
  const now = new Map(current.map((concept) => [concept.id, concept]));
  const before = new Map(committed.map((concept) => [concept.id, concept]));
  const held: { concept: T; approved: boolean }[] = [];
  const pending: string[] = [];
  for (const id of [...new Set([...now.keys(), ...before.keys()])].sort(byCodeUnit)) {
    const found = inForce<T>({ current: now.get(id), committed: before.get(id) });
    const file = now.get(id)?.path ?? before.get(id)?.path;
    if (found.pending && file !== undefined) pending.push(file);
    if (found.concept !== undefined) held.push({ concept: found.concept, approved: found.version !== 'none' });
  }
  return { held, pending };
}

/** The shape the catalog gives back: no key without a value. */
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function rowOf(scope: RuleScope, { concept }: ActiveRule): RuleRow {
  const approval = approvalOf(concept);
  return plain<RuleRow>({
    scope,
    id: concept.id,
    class: 'authored',
    status: concept.status,
    check: concept.check === null ? null : { ...concept.check },
    approvedWay: concept.approved_way,
    source: concept.path ?? concept.id,
    verifiedBy: approval.state === 'approved' ? approval.by : null,
    verifiedAt: approval.state === 'approved' ? approval.at : null,
    contentSha256: conceptHash(concept.frontmatter, concept.body),
    stale: false,
  });
}

const BUILTIN_SOURCE = 'a built-in rule of gsd-atlas';

const BUILTIN_COPY: Copy = {
  scope: 'builtin',
  whole: true,
  rows: BUILTIN_FAMILIES.map((family) =>
    plain<RuleRow>({
      scope: 'builtin',
      id: family.id,
      class: family.class,
      status: 'stable',
      check: { kind: 'builtin' },
      approvedWay: family.approved_way,
      source: BUILTIN_SOURCE,
      verifiedBy: 'gsd-atlas',
      verifiedAt: null,
      contentSha256: createHash('sha256').update(JSON.stringify(family)).digest('hex'),
      stale: false,
    }),
  ),
};

/** Bring one scope of the catalog up to date, writing nothing when it already says so. */
function writeCopy(catalog: Catalog, { scope, whole, rows }: Copy): void {
  const held = [...catalog.rules([scope])].sort((a, b) => byCodeUnit(a.id, b.id));
  const target = new Map(rows.map((row) => [row.id, row]));
  if (!whole) for (const row of held) if (!target.has(row.id)) target.set(row.id, { ...row, stale: true });
  const next = [...target.values()].sort((a, b) => byCodeUnit(a.id, b.id));
  if (isDeepStrictEqual(held, next)) return;
  const onlyStale = isDeepStrictEqual(
    held.map((row) => ({ ...row, stale: true })),
    next,
  );
  if (onlyStale) catalog.markStale(scope, true);
  else catalog.replaceRules(scope, next);
}

/**
 * Adds what the store holds for the worktree under the rules `seen` names to `review`, and gives what writes the list
 * back. A list found under other rules is removed. A store that fails leaves the list in memory.
 */
function recall(store: ReviewStore, repo: Resolved, seen: string, review: Set<string>): (grown: boolean) => void {
  const repository = repo.identity.storeId;
  const rules = createHash('sha256').update(seen).digest('hex');
  let unsaved = false;
  const save = (): void => {
    try {
      store.setExceptionReviews(repository, repo.worktree, rules, [...review]);
      unsaved = false;
    } catch {
      unsaved = true;
    }
  };
  try {
    const found = store.exceptionReviews(repository, repo.worktree, rules);
    for (const id of found) review.add(id);
    if (found.length === 0 || review.size > found.length) save();
  } catch {
    unsaved = true;
  }
  return (grown) => {
    if (grown || unsaved) save();
  };
}

export function createRuleSets(options: RuleSetsOptions): RuleSets {
  const { clock } = options;
  const readerFor = options.readerFor ?? createFolderReader;
  const open = options.catalog.open ?? openCatalog;
  const kept = new Map<string, Kept>();
  const sharedFolders = new Map<string, Folder>();
  /** The work on one repository or folder, one job after the other. */
  const turns = new Map<string, Promise<unknown>>();
  /** What each scope was last brought to, so that the catalog is opened only when that differs. */
  const written = new Map<RuleScope, string>();
  let catalogFailed = false;
  let writing: Promise<unknown> = Promise.resolve();
  let closed = false;

  const inTurn = <T>(key: string, job: () => Promise<T>): Promise<T> => {
    const next = (turns.get(key) ?? Promise.resolve()).then(job);
    turns.set(key, next.catch(ignore));
    return next;
  };

  const keptFor = (key: string): Kept => {
    const entry = kept.get(key) ?? { review: new Set<string>() };
    // The last one asked for is the last one dropped.
    kept.delete(key);
    kept.set(key, entry);
    for (const [oldest] of kept) {
      if (kept.size <= KEPT_WORKTREES) break;
      kept.delete(oldest);
      turns.delete(oldest);
    }
    return entry;
  };

  const keyOf = (repo: Resolved): string => `repository\0${repo.identity.storeId}\0${repo.worktree}`;

  const sharedFolder = (dir: string): Promise<Folder> =>
    inTurn(`shared\0${dir}`, async () => {
      const folder = await readFolder(dir, { prefix: '', adapter: 'shared', root: '' }, sharedFolders.get(dir), readerFor);
      sharedFolders.set(dir, folder);
      return folder;
    });

  const reportOf = (
    scope: 'repo' | 'shared',
    set: RuleSet,
    rest: Pick<BundleReport, 'drafts' | 'unreadable' | 'pending'>,
    ids: { readonly ended: readonly string[]; readonly review: ReadonlySet<string> },
  ): BundleReport => {
    const mine = scope === 'repo' ? 'repository' : 'shared';
    const shown = (all: Iterable<string>): string[] => [...all].filter((id) => id.startsWith(`${scope}/`)).sort(byCodeUnit);
    return {
      rules: set.rules.filter((rule) => rule.scope === mine).length,
      exceptions: set.exceptions.filter((exception) => exception.scope === mine).length,
      lowerings: set.lowerings.filter((lowering) => lowering.scope === mine).length,
      ...rest,
      ended: shown(ids.ended),
      review: shown(ids.review),
    };
  };

  const load = async (repo: Resolved, shared: Shared, at?: string): Promise<Loaded> => {
    // A view with another folder or commit is kept apart, so that it does not empty the list of the host's own view.
    const ofHost = at === undefined && shared === settings;
    const key = ofHost ? keyOf(repo) : `${keyOf(repo)}\0${at ?? ''}\0${shared === settings ? '' : (shared.dir ?? '')}`;
    const entry = keptFor(key);
    const [current, committed] = await inTurn(key, async () => {
      const folder = await repositoryFolder(repo.worktree, entry.folder, readerFor);
      const commit = at === undefined ? await atHead(repo, entry.committed, EMPTY, commitBundle) : await committedAt(repo.tree, at);
      entry.folder = folder;
      entry.committed = commit;
      return [folder, commit] as const;
    });
    const outside = shared.dir === undefined ? undefined : await sharedFolder(shared.dir);
    // A commit that could not be read says nothing of the rules, so the kept list is left as it is.
    const store = ofHost && !committed.failed ? await options.reviews?.().catch(() => undefined) : undefined;
    const seen = JSON.stringify([current.stamp, committed.head, outside?.stamp ?? null]);
    if (entry.seen !== seen) {
      entry.review.clear();
      entry.save = undefined;
    }
    entry.seen = seen;
    if (store !== undefined) entry.save ??= recall(store, repo, seen, entry.review);

    const own = current.bundle;
    const before = committed.value;
    const theirs = outside?.bundle ?? EMPTY;
    const rules = versions(own.rules, before.rules);
    const exceptions = versions(own.exceptions, before.exceptions);
    const lowerings = versions(own.lowerings, before.lowerings);
    const name = shared.dir === undefined ? '' : path.basename(shared.dir);
    const problems = theirs.unreadable;
    const state: RuleSet['shared'] = shared.configIgnored ? 'unreadable' : outside === undefined ? 'none' : problems.length > 0 ? 'unreadable' : 'ready';

    const set: RuleSet = {
      rules: [
        ...rules.held.map(({ concept, approved }): ActiveRule => ({ id: concept.id, scope: 'repository', concept, enforced: approved })),
        // A shared folder has no committed version: what nobody approved there advises.
        ...theirs.rules.map((concept): ActiveRule => ({ id: concept.id, scope: 'shared', concept, enforced: approvalOf(concept).state === 'approved', bundle: name })),
      ],
      exceptions: [
        ...exceptions.held.map(({ concept }) => ({ id: concept.id, scope: 'repository' as const, concept })),
        ...theirs.exceptions.map((concept) => ({ id: concept.id, scope: 'shared' as const, concept })),
      ],
      lowerings: lowerings.held.map(({ concept }) => ({ id: concept.id, scope: 'repository' as const, concept })),
      unreadable:
        own.unreadable.filter(({ path: file, problem }) => problem !== 'source_not_allowed' && !file.startsWith(DRAFTS)).length + (committed.failed ? 1 : 0),
      shared: state,
      ...(shared.configIgnored ? { configIgnored: true } : {}),
    };

    const failures: SourceFailure[] = [];
    if (current.stamp === 'refused') failures.push({ source: 'repo', reason: 'refused' });
    if (committed.failed) failures.push({ source: 'repo', reason: 'commit_unreadable' });
    const folderProblem = problems.find(({ problem }) => problem === 'folder_missing' || problem === 'folder_incomplete')?.problem;
    if (shared.configIgnored) failures.push({ source: 'shared', reason: 'user_config_ignored' });
    else if (state === 'unreadable') failures.push({ source: 'shared', reason: folderProblem ?? 'rule_unreadable' });

    const ids = { ended: applyPrecedence({ breaks: [], advice: [] }, set, new Date(clock.now()).toISOString().slice(0, 10)).ended, review: entry.review };
    const listed = (bundle: Bundle): BundleReport['unreadable'] => bundle.unreadable.map(({ path: file, problem }) => ({ path: file, problem }));
    const pending = [...rules.pending, ...exceptions.pending, ...lowerings.pending].sort(byCodeUnit);
    const found: HostRuleSet = {
      set,
      bundle: {
        repository: reportOf('repo', set, { drafts: own.drafts.map((draft) => draft.path), unreadable: listed(own), pending }, ids),
        shared:
          outside === undefined
            ? null
            : reportOf(
                'shared',
                set,
                // A problem of the folder itself is no file of it: it is the failure.
                { drafts: theirs.drafts.map((draft) => draft.path), unreadable: listed(theirs).filter(({ problem }) => !problem.startsWith('folder_')), pending: [] },
                ids,
              ),
      },
      failures: failures.sort(bySource),
    };

    const scope: RuleScope = `repo:${repo.identity.storeId}`;
    const rowsOf = (mine: ActiveRule['scope'], into: RuleScope): RuleRow[] => set.rules.filter((rule) => rule.scope === mine).map((rule) => rowOf(into, rule));
    const there = current.stamp !== 'absent' && current.stamp !== 'refused';
    return {
      found,
      copies: [
        BUILTIN_COPY,
        { scope: 'shared', whole: state === 'ready', rows: rowsOf('shared', 'shared') },
        { scope, whole: there && set.unreadable === 0, rows: rowsOf('repository', scope) },
      ],
    };
  };

  const sync = (copies: readonly Copy[]): Promise<unknown> => {
    writing = writing.then(async () => {
      const due = copies.map((copy) => ({ copy, print: JSON.stringify([copy.whole, copy.rows]) })).filter(({ copy, print }) => written.get(copy.scope) !== print);
      if (closed || due.length === 0) return;
      try {
        const catalog = await open({ file: options.catalog.file });
        try {
          for (const { copy, print } of due) {
            writeCopy(catalog, copy);
            written.set(copy.scope, print);
          }
        } finally {
          catalog.close();
        }
        catalogFailed = false;
      } catch {
        // The rules in memory still apply. The next call tries again.
        catalogFailed = true;
      }
    });
    return writing;
  };

  const withCatalog = (found: HostRuleSet): HostRuleSet =>
    catalogFailed ? { ...found, failures: [...found.failures, { source: 'catalog', reason: 'catalog_unavailable' }].sort(bySource) } : found;

  /** The shared folder as the person's settings have it: the host's own view. */
  const settings: Shared = { dir: options.configIgnored ? undefined : options.sharedDir, configIgnored: options.configIgnored };

  const read = async (repo: Resolved): Promise<HostRuleSet> => withCatalog((await load(repo, settings)).found);

  return {
    async forRepository(repo) {
      const { found, copies } = await load(repo, settings);
      await sync(copies);
      return withCatalog(found);
    },
    read,
    failures: async (repo) => (await read(repo)).failures,
    reviewed(repo, exceptions) {
      const entry = kept.get(keyOf(repo));
      if (entry === undefined) return;
      const before = entry.review.size;
      for (const id of exceptions) entry.review.add(id);
      entry.save?.(entry.review.size > before);
    },
    withShared: (dir) => ({ forRepository: async (repo) => (await load(repo, { dir, configIgnored: false })).found }),
    viewOf: ({ committed, sharedDir }) => ({
      forRepository: async (repo) =>
        withCatalog((await load(repo, sharedDir === undefined ? settings : { dir: sharedDir, configIgnored: false }, committed)).found),
    }),
    catalogFile: options.catalog.file,
    sharedDir: options.sharedDir,
    now: () => clock.now(),
    async close() {
      closed = true;
      await Promise.allSettled([...turns.values(), writing]);
    },
  };
}

const LIST_KIND = 'rules_list';
const LIST_SCHEMA = 'gsd-atlas.rules/1';
const REFRESH_KIND = 'rules_refresh';
const REFRESH_SCHEMA = 'gsd-atlas.rules-refresh/1';
const REFRESH_FORBIDDEN = "Node's data is refreshed only by a person at a terminal; this server cannot start a download.";
/** The reply of a refresh when the user turned the download off. */
const REFRESH_OFF = { off: true, built: [], kept: [], failed: [] };
const REPOSITORY_ARGS = z.strictObject({ repo: z.string().min(1).optional(), cwd: z.string().min(1).optional() });
const NOT_A_REPO = 'repo must be an existing directory inside a git repository.';
const PREVIEW_KIND = 'rules_preview';
const PREVIEW_SCHEMA = 'gsd-atlas.rules-preview/1';
const APPLY_KIND = 'rules_apply';
const APPLIED_SCHEMA = 'gsd-atlas.rules-applied/1';
const APPLY_FORBIDDEN = 'A rule is changed only by a person at a terminal; this server cannot write one. A proposal goes under okf/atlas/drafts/.';

/** The three changes a person makes. The Rulebook checks every value; this checks that nothing else was sent. */
const CHANGE = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('allow'), rule: z.string(), api: z.string(), reason: z.string(), in: z.string().optional(), until: z.string().optional() }),
  z.strictObject({ op: z.literal('lower'), rule: z.string(), reason: z.string() }),
  z.strictObject({ op: z.literal('approve'), path: z.string() }),
]);
const PREVIEW_ARGS = z.strictObject({ ...REPOSITORY_ARGS.shape, change: CHANGE });
const APPLY_ARGS = z.strictObject({ ...PREVIEW_ARGS.shape, sha256: z.string().optional(), human_id: z.string().optional() });

/** The Rulebook's reasons in words. None holds text of a file. */
const REFUSALS: Readonly<Record<ApplyRefusalReason, string>> = {
  not_a_person: 'Only a person at a terminal changes a rule.',
  no_preview: 'Nothing was written, because no preview was shown first.',
  stale_preview: 'The files or the facts changed after the preview, so nothing was written; run the command again.',
  invalid_human_id: 'A reviewer id is a name, such as a team or user name: letters, digits and . _ @ -, at most 64 characters, so nothing was written.',
  missing_reason: 'An exception or a lowered rule needs a reason.',
  unknown_rule: 'No rule that applies here has that id; "gsd-atlas rules" lists them.',
  invalid_api: 'That is not the name of an API as a finding writes it.',
  invalid_folder: "A folder or file is named from the repository's root, with forward slashes and without `..`.",
  invalid_date: 'The last day is written as YYYY-MM-DD and has not passed.',
  business_rule: 'A shared rule is not opened or changed from a repository.',
  protected_rule: 'That rule takes no exception and is not lowered: a person changes the protected files themselves.',
  not_a_builtin_rule: 'Only a built-in rule can be lowered.',
  not_a_draft: 'That is no draft and no rule file under okf/ of this repository.',
  nothing_pending: 'Nothing in that file waits for an approval.',
  unreadable: 'A file this change reads or would write does not read as a rule file, so nothing was written.',
  use_profile_confirm: 'The environment profile is confirmed with "gsd-atlas profile confirm".',
  write_refused: 'The path leads out of the repository or cannot be used, so nothing was written.',
  write_failed: 'The file could not be written.',
};

/** What the host gives the requests about rules. */
export interface RulesRequestDeps {
  readonly sets: Pick<RuleSets, 'read' | 'forRepository' | 'catalogFile' | 'now'>;
  resolve(selection: Selection): Promise<Resolved | null>;
  readonly facts: Pick<FactsKeeper, 'refresh' | 'typesOf'>;
  /** The Node range `repo` needs facts for. Null: none. */
  factsRangeOf(repo: Resolved): Promise<string | null>;
  /** The profile of the repository as it stands. Null: it can not be read. */
  readingOf(repo: Resolved): Promise<ProfileReading | null>;
  /** Run a job in the interactive slot. */
  held(job: () => Promise<Envelope>): Promise<Envelope>;
  /** Where what a person overruled is counted. Absent: nowhere. */
  readonly verdictMetrics?: Pick<VerdictMetrics, 'overruled'>;
}

interface ListedRule {
  /** As a finding shows it: `atlas/…`, `repo/…` or `shared/…`. */
  readonly id: string;
  readonly title: string;
  readonly scope: 'builtin' | 'repository' | 'shared';
  readonly status: string;
  /** Whether it can block: a check, an approval and an approved way, and no lowering. */
  readonly enforced: boolean;
  readonly approval: { readonly state: ReturnType<typeof approvalOf>['state']; readonly by?: string; readonly at?: string };
  readonly check: Readonly<Record<string, unknown>> | null;
  readonly approved_way: { readonly text: string; readonly example?: string | undefined } | null;
  readonly platforms: readonly string[];
  readonly source: string;
  readonly bundle?: string;
  readonly lowered_by?: string;
}

const shownAs = ({ scope, id }: { readonly scope: 'repository' | 'shared'; readonly id: string }): string => `${scope === 'shared' ? 'shared' : 'repo'}/${id}`;

/** Every rule that applies, with what was said about it, and what of its sources could not be read. */
function listingOf({ set, bundle, failures }: HostRuleSet) {
  const builtin = BUILTIN_FAMILIES.map((family): ListedRule => {
    const lowered = set.lowerings.find(({ scope, concept }) => scope === 'repository' && concept.rule === family.id && approvalOf(concept).state === 'approved');
    return {
      id: family.id,
      title: family.title,
      scope: 'builtin',
      status: 'stable',
      enforced: lowered === undefined,
      approval: { state: 'approved', by: 'gsd-atlas' },
      check: { kind: 'builtin' },
      approved_way: family.approved_way,
      platforms: family.platforms,
      source: BUILTIN_SOURCE,
      ...(lowered === undefined ? {} : { lowered_by: shownAs(lowered) }),
    };
  });
  const authored = set.rules.map((rule): ListedRule => {
    const { concept } = rule;
    return {
      id: shownAs(rule),
      title: concept.title,
      scope: rule.scope,
      status: concept.status,
      enforced: rule.enforced && concept.check !== null && concept.approved_way !== null,
      approval: approvalOf(concept),
      check: concept.check === null ? null : { ...concept.check },
      approved_way: concept.approved_way,
      platforms: concept.platforms,
      source: concept.path ?? shownAs(rule),
      ...(rule.bundle === undefined ? {} : { bundle: rule.bundle }),
    };
  });
  return {
    rules: [...builtin, ...authored],
    exceptions: set.exceptions.map((each) => {
      const { rule, api, in: folder, until, reason } = each.concept;
      return { id: shownAs(each), rule, api, in: folder, until, reason, approval: approvalOf(each.concept) };
    }),
    lowerings: set.lowerings.map((each) => ({ id: shownAs(each), rule: each.concept.rule, reason: each.concept.reason, approval: approvalOf(each.concept) })),
    bundle,
    failures,
  };
}

/** Open to every origin: it writes nothing and grants no power. */
async function listRequest(request: Request, deps: RulesRequestDeps): Promise<Envelope> {
  const parsed = REPOSITORY_ARGS.safeParse(request.args ?? {});
  if (!parsed.success) return errorEnvelope('invalid_args', firstProblem(parsed.error));
  const repo = await deps.resolve(parsed.data);
  if (repo === null) return errorEnvelope('not_a_repo', NOT_A_REPO);
  return okEnvelope(LIST_SCHEMA, listingOf(await deps.sets.read(repo)));
}

/** A person's refresh: it waits for the download and takes no Governor slot, which would hold other work up. */
async function refreshRequest(request: Request, deps: RulesRequestDeps): Promise<Envelope> {
  const parsed = REPOSITORY_ARGS.safeParse(request.args ?? {});
  if (!parsed.success) return errorEnvelope('invalid_args', firstProblem(parsed.error));
  const repo = await deps.resolve(parsed.data);
  if (repo === null && parsed.data.repo !== undefined) return errorEnvelope('not_a_repo', NOT_A_REPO);
  const range = repo === null ? null : await deps.factsRangeOf(repo);
  const reading = repo === null ? null : await deps.readingOf(repo);
  const project = repo === null || reading === null ? undefined : { worktree: repo.worktree, reading };
  const report = await deps.facts.refresh(range ?? undefined, project);
  // With the download off and a catalog that needed nothing, the reply says only that the download is off.
  const untouched = 'off' in report && !report.repaired && report.failed.length === 0;
  return okEnvelope(REFRESH_SCHEMA, untouched ? REFRESH_OFF : report);
}

type Allowed = Extract<ApplyRequest, { readonly op: 'allow' }>;

/** A file that is neither read nor written: the use that is to be allowed is taken to stand in it. */
const ALLOWED_USE = 'allowed-use.ts';

/**
 * What an exception records of the fact behind the use it allows, so that a later change of the fact is seen (D-17): the
 * judge is asked about that one use. Undefined: no built-in rule finds it, or the facts are not there.
 */
async function factOf(repo: Resolved, { rule, api }: Allowed, deps: RulesRequestDeps): Promise<string | undefined> {
  if (!rule.startsWith('atlas/')) return undefined;
  try {
    const engines = await deps.factsRangeOf(repo);
    const catalog = await openCatalog({ file: deps.sets.catalogFile });
    try {
      const facts = withTypeFacts(factsFrom(catalog, engines), catalog, deps.facts.typesOf(repo) ?? []);
      const nowhere = { startLine: 0, startColumn: 0, endLine: 0, endColumn: 0 };
      const use: ApiUse = { key: foldKey(api), form: 'named_import', span: nowhere, expression: null, in_error: false, static_import: true, guard: null };
      const { breaks, advice } = await judge(
        { lane: 'fast', enforcing: true, changes: [{ path: ALLOWED_USE, before: null, after: '' }], platform: PROJECT_PLATFORM, engines },
        { facts, analyser: { analyse: () => Promise.resolve({ uses: [use] }) } },
      );
      const found = [...breaks, ...advice].find((each) => each.rule.id === rule && each.key === use.key);
      return found === undefined ? undefined : factHash(found);
    } finally {
      catalog.close();
    }
  } catch {
    return undefined;
  }
}

/** What a change is planned against. The preview and the write that follows it are given the same. */
async function inputFor(repo: Resolved, change: ApplyRequest, deps: RulesRequestDeps): Promise<PreviewInput> {
  const { set } = await deps.sets.read(repo);
  const factSha256 = change.op === 'allow' ? await factOf(repo, change, deps) : undefined;
  return { fs: projectFs(repo), set, request: change, now: deps.sets.now(), ...(factSha256 === undefined ? {} : { factSha256 }) };
}

/** The Rulebook's refusal as an envelope: a sentence, with its fixed reason as the subject. */
function refused({ code, reason }: ApplyRefusal): Envelope {
  return failEnvelope(ERROR_SCHEMA, [diagnostic(code, 'error', REFUSALS[reason], reason)]);
}

/** The Atlas version an approval records. The package's own file is two levels up, from `src` as from `dist`. */
function atlasVersion(): string {
  return z.object({ version: z.string() }).parse(JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))).version;
}

/** Open to every origin: it writes nothing and grants no power. */
async function previewRequest(request: Request, deps: RulesRequestDeps): Promise<Envelope> {
  const parsed = PREVIEW_ARGS.safeParse(request.args ?? {});
  if (!parsed.success) return errorEnvelope('invalid_args', firstProblem(parsed.error));
  const { repo: named, cwd, change } = parsed.data;
  const repo = await deps.resolve({ repo: named, cwd });
  if (repo === null) return errorEnvelope('not_a_repo', NOT_A_REPO);
  const preview = await previewApply(await inputFor(repo, change as ApplyRequest, deps));
  if (!preview.ok) return refused(preview);
  const { ok: _ok, ...shown } = preview;
  return okEnvelope(PREVIEW_SCHEMA, shown);
}

/** An exception or a lowering as it is written, by the folder of its kind. */
const OVERRULING = /^okf\/atlas\/(exceptions|lowered)\/(.+)\.md$/;

/**
 * Counts what a person overruled: a use they allowed or a rule they lowered, also by approving a proposal for one. Only
 * the rule's family is counted.
 */
function countOverruled(deps: RulesRequestDeps, repo: Resolved, change: ApplyRequest, written: string, inForce: RuleSet | undefined): void {
  if (change.op !== 'approve') {
    deps.verdictMetrics?.overruled(repo, change.op, familyOf(change.rule));
    return;
  }
  const [, folder, id] = OVERRULING.exec(written) ?? [];
  const list = folder === 'exceptions' ? inForce?.exceptions : folder === 'lowered' ? inForce?.lowerings : undefined;
  const rule = list?.find((each) => each.scope === 'repository' && each.id === id)?.concept.rule;
  if (rule !== undefined) deps.verdictMetrics?.overruled(repo, folder === 'exceptions' ? 'allow' : 'lower', familyOf(rule));
}

async function applyRequest(request: Request, context: RequestContext, deps: RulesRequestDeps): Promise<Envelope> {
  const parsed = APPLY_ARGS.safeParse(request.args ?? {});
  if (!parsed.success) return errorEnvelope('invalid_args', firstProblem(parsed.error));
  const { repo: named, cwd, change, sha256, human_id: humanId } = parsed.data;
  const repo = await deps.resolve({ repo: named, cwd });
  if (repo === null) return errorEnvelope('not_a_repo', NOT_A_REPO);
  const written = await applyChangeSet({
    ...(await inputFor(repo, change as ApplyRequest, deps)),
    writer: notingWriter(createRepositoryWriter(repo.worktree), repo.worktree),
    previewSha256: sha256,
    humanId: humanId ?? '',
    origin: context.origin,
    clock: { now: () => deps.sets.now() },
    version: atlasVersion(),
  });
  if (!written.ok) return refused(written);
  // The catalog's copy follows the files. A copy that can not be written takes nothing back.
  const inForce = await deps.sets.forRepository(repo).catch(() => undefined);
  if (written.already !== true) countOverruled(deps, repo, change as ApplyRequest, written.path, inForce?.set);
  const { ok: _ok, ...done } = written;
  return okEnvelope(APPLIED_SCHEMA, done);
}

/** Every request kind that starts with `rules_`. */
export async function rulesRequest(request: Request, context: RequestContext, deps: RulesRequestDeps): Promise<Envelope> {
  // Only a person starts a download on demand; an agent is refused before the arguments are read.
  if (request.kind === REFRESH_KIND) return context.origin === 'cli' ? refreshRequest(request, deps) : errorEnvelope('not_permitted', REFRESH_FORBIDDEN);
  // An agent never changes a rule, whatever the request carries. Checked before the arguments are read.
  if (request.kind === APPLY_KIND) return context.origin === 'cli' ? deps.held(() => applyRequest(request, context, deps)) : errorEnvelope('not_permitted', APPLY_FORBIDDEN);
  if (request.kind === PREVIEW_KIND) return deps.held(() => previewRequest(request, deps));
  if (request.kind === LIST_KIND) return deps.held(() => listRequest(request, deps));
  return errorEnvelope('unknown_kind', `request kind ${short(JSON.stringify(request.kind))} is not known to this host`);
}
