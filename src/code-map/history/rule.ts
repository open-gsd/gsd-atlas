/**
 * When a rule or the environment profile changed, and what of it (HIST-03). The commits are those of one walk of the
 * history, so a move from `okf/atlas/drafts/` is seen as git recorded it, and no file that git takes to be a copy of
 * another is followed. Each version is compared with the one before it by the concept reader.
 *
 * An answer names keys that changed. It holds no value of a key and no word of a version, so it holds neither who
 * approved nor what a rule said before. It reads the history from commits only: a file that is being written changes
 * nothing of the list.
 */
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import {
  CONCEPT_MAX_BYTES,
  PROFILE_CONCEPT_PATH,
  RULE_IDS,
  draftPathOf,
  inForce,
  loadCommitBundle,
  loadSharedBundle,
  loadWorkingBundle,
  parseConcept,
  readConfirmed,
  readWorkingConcept,
  ruleFile,
  ruleName,
  targetOfDraft,
} from '../../rulebook/index.ts';
import type { Concept, NamedRule, RuleFile } from '../../rulebook/index.ts';
import { SourceTreeError, TIMELINE_LIMITS } from '../../source-tree/index.ts';
import type { SourceTree } from '../../source-tree/index.ts';
import { RULE_TEXTS } from './messages.ts';
import type { HistoryGapCode } from './messages.ts';
import { PAGE_COMMITS, decodeCursor, encodeCursor, hashOf } from './timeline.ts';
import type { HistoryGap } from './timeline.ts';

/** How an answer names the environment profile. */
export const PROFILE_RULE = 'environment-profile';
/** How long one question of a rule may take. */
const DEADLINE_MS = 30_000;

export type RuleTree = Pick<
  SourceTree,
  'identity' | 'worktrees' | 'resolveCommit' | 'walk' | 'listTree' | 'readMany' | 'readBlobs' | 'listStaged' | 'hashPaths' | 'unignoredPaths' | 'during'
>;

export interface RuleDeps {
  /** What a cursor is bound to beside its question: the id of the repository's store. */
  readonly repository: string;
  readonly tree: RuleTree;
  /** The version of Atlas that runs. */
  readonly version: string;
  /** The shared folder of the person's settings, and what opens a Source Tree on it. Absent: none is named. */
  readonly shared?: { readonly dir: string; readonly home: string; readonly open: (dir: string) => RuleTree } | undefined;
}

export interface RuleQuestion {
  /** The root of the worktree. */
  readonly worktree: string;
  /** The rule as a verdict names it, or `environment-profile`. */
  readonly rule: string;
  readonly cursor?: string | undefined;
}

/** The parts of a concept that a commit can change. They are Atlas's own names: no value of a key is in an answer. */
export type RuleKey =
  | 'status'
  | 'approval'
  | 'lifecycle'
  | 'check'
  | 'approved_way'
  | 'platforms'
  | 'sources'
  | 'generated'
  | 'profile'
  | 'confirmation'
  | 'other_keys';

export interface RuleChange {
  readonly commit: string;
  readonly date: string;
  readonly subject: string;
  /** Null where Atlas could not compare. */
  readonly keys: readonly RuleKey[] | null;
  /** True when the title or the text changed; null where Atlas could not compare. */
  readonly words: boolean | null;
  readonly file?: 'added' | 'removed' | 'moved';
  /** The version of the commit does not read as a concept. */
  readonly unreadable?: true;
}

export interface RuleHistory {
  readonly refused?: undefined;
  readonly path?: string;
  /** The version that applies now; null where Atlas does not know. */
  readonly holds: 'current' | 'committed' | 'none' | null;
  readonly uncommitted: boolean | null;
  /** The page, newest first; null where Atlas has no history to read, which is not the same as no change. */
  readonly changes: readonly RuleChange[] | null;
  readonly total: number | null;
  readonly gaps: readonly HistoryGap[];
  /** The cursor for what follows the first `shown` changes of the page; undefined where nothing follows. */
  after(shown: number): string | undefined;
}

export type RuleAnswer = { readonly refused: 'bad_cursor' } | RuleHistory;

type Holds = RuleHistory['holds'];

const gap = (code: HistoryGapCode, about = '', text?: string): HistoryGap => ({ code, about, ...(text === undefined ? {} : { text }) });

/** An answer with no history to read. */
const notKnown = (why: HistoryGap, holds: Holds = null, more: { readonly path?: string; readonly uncommitted?: boolean } = {}): RuleHistory => ({
  ...more,
  holds,
  uncommitted: more.uncommitted ?? null,
  changes: null,
  total: null,
  gaps: [why],
  after: () => undefined,
});

/** A file of one repository whose history answers the question. */
interface Subject {
  readonly tree: RuleTree;
  /** The root of the worktree that git is run in. */
  readonly root: string;
  readonly head: string | null;
  /** The file the question is about. */
  readonly path: string;
  /** The place where the concept applies, and the place of its proposal; null where there is none. */
  readonly target: string | null;
  readonly draft: string | null;
  readonly holds: Holds;
}

const headOf = async (tree: RuleTree, root: string): Promise<string | null | undefined> => (await tree.worktrees()).find((each) => each.path === root)?.head;

// ---------------------------------------------------------------------------------------------
// Which file the question is about.

async function profileSubject(deps: RuleDeps, tree: RuleTree, worktree: string): Promise<Subject | RuleHistory> {
  const head = (await headOf(tree, worktree)) ?? null;
  const working = await readWorkingConcept(worktree, PROFILE_CONCEPT_PATH);
  const committed = head === null ? undefined : (await tree.readMany(head, [PROFILE_CONCEPT_PATH], { maxBlobBytes: CONCEPT_MAX_BYTES })).blobs.get(PROFILE_CONCEPT_PATH);
  const confirmed = (text: string | undefined): boolean => {
    const concept = text === undefined ? undefined : parseConcept(text);
    return concept !== undefined && !('error' in concept) && readConfirmed(concept.frontmatter).ok;
  };
  if (working.kind === 'missing' && (committed === undefined || committed === null)) return notKnown(gap('rule_not_found', PROFILE_RULE, RULE_TEXTS.no_profile));
  const holds: Holds = confirmed(working.kind === 'ok' ? working.text : undefined)
    ? 'current'
    : confirmed(committed === undefined || committed === null ? undefined : new TextDecoder().decode(committed))
      ? 'committed'
      : 'none';
  return { tree, root: worktree, head, path: PROFILE_CONCEPT_PATH, target: PROFILE_CONCEPT_PATH, draft: null, holds };
}

/** The place of a rule and of its proposal, from the file that the id stands for. */
const places = (file: RuleFile): Pick<Subject, 'path' | 'target' | 'draft'> =>
  file.draft ? { path: file.path, target: targetOfDraft(file.path), draft: file.path } : { path: file.path, target: file.path, draft: draftPathOf(file.path) };

async function repositorySubject(tree: RuleTree, worktree: string, named: NamedRule, rule: string): Promise<Subject | RuleHistory> {
  const head = (await headOf(tree, worktree)) ?? null;
  const working = await loadWorkingBundle(worktree);
  const committed = head === null ? undefined : await loadCommitBundle(tree, head);
  const file = ruleFile(named.id, committed === undefined ? [working] : [working, committed]);
  if (file === undefined) return notKnown(gap('rule_not_found', rule));
  const current = working.rules.find((each) => each.id === named.id);
  const holds = file.draft
    ? 'none'
    : inForce({
        current: current ?? (working.unreadable.some((each) => each.path === file.path) ? 'unreadable' : undefined),
        committed: committed?.rules.find((each) => each.id === named.id),
      }).version;
  return { tree, root: worktree, head, ...places(file), holds };
}

const realOf = (dir: string): string => {
  try {
    return fs.realpathSync.native(dir);
  } catch {
    return dir;
  }
};

/**
 * The shared folder is outside every project. git is run in it only where it is the top folder of its own repository:
 * a repository around it is not what the settings name, and the home folder holds far more than rules.
 */
async function sharedSubject(deps: RuleDeps, signal: AbortSignal, named: NamedRule, rule: string): Promise<Subject | RuleHistory> {
  const { shared } = deps;
  if (shared === undefined) return notKnown(gap('rule_shared_not_set', rule));
  const dir = realOf(shared.dir);
  const onDisk = await loadSharedBundle(dir);
  const holds: Holds = inForce({ current: onDisk.rules.find((each) => each.id === named.id) }).version;
  if (!fs.existsSync(path.join(dir, '.git')) || dir === realOf(shared.home)) {
    const file = ruleFile(named.id, [onDisk]);
    return file === undefined ? notKnown(gap('rule_not_found', rule)) : notKnown(gap('rule_shared_no_repository', rule), holds);
  }
  try {
    const tree = shared.open(dir).during({ signal });
    const head = await headOf(tree, dir);
    if (head === undefined) return notKnown(gap('rule_shared_unavailable', rule), holds);
    const committed = head === null ? undefined : await loadCommitBundle(tree, head, 'shared');
    const file = ruleFile(named.id, committed === undefined ? [onDisk] : [onDisk, committed]);
    if (file === undefined) return notKnown(gap('rule_not_found', rule));
    // A shared folder has no drafts.
    return { tree, root: dir, head, path: file.path, target: file.path, draft: null, holds };
  } catch (error) {
    if (!(error instanceof SourceTreeError)) throw error;
    return notKnown(gap('rule_shared_unavailable', rule), holds);
  }
}

// ---------------------------------------------------------------------------------------------
// The commits.

/** One commit that changed the concept, with the blobs of its file before and after. */
interface Touched {
  readonly id: string;
  readonly date: string;
  readonly subject: string;
  readonly path: string;
  readonly before: string | null;
  readonly after: string | null;
  readonly file?: 'added' | 'removed' | 'moved';
}

interface Walked {
  readonly touched: readonly Touched[];
  /** False where the walk did not reach the start of the file. */
  readonly ended: boolean;
  readonly failed?: 'history_unavailable' | 'commit_missing';
}

const fileOfStatus = (status: 'A' | 'M' | 'D'): 'added' | 'removed' | undefined => (status === 'A' ? 'added' : status === 'D' ? 'removed' : undefined);

/**
 * The commits of the concept from `commit` back to the one that added its file. A commit of its proposal counts while
 * there is no concept in the place yet: a proposal for a rule that stands changes the proposal and not the rule.
 */
async function walked({ tree, root, target, draft }: Subject, commit: string, targetHeld: boolean, signal: AbortSignal): Promise<Walked> {
  const touched: Touched[] = [];
  let proposals = !targetHeld;
  try {
    for await (const made of tree.walk(root, { commit })) {
      const { id, date, subject } = made;
      const placed = made.files.find((each) => each.path === target);
      const proposal = made.files.find((each) => each.path === draft);
      const add = (at: string, before: string | null, after: string | null, file: Touched['file']): void => {
        touched.push({ id, date, subject, path: at, before, after, ...(file === undefined ? {} : { file }) });
      };
      if (placed !== undefined) {
        if (placed.status === 'A' && proposal?.status === 'D') {
          add(placed.path, proposal.before, placed.after, 'moved');
          proposals = true;
        } else {
          add(placed.path, placed.before, placed.after, fileOfStatus(placed.status));
          if (placed.status === 'A') return { touched, ended: true };
          proposals = false;
        }
      } else if (proposals && proposal !== undefined) {
        add(proposal.path, proposal.before, proposal.after, fileOfStatus(proposal.status));
        if (proposal.status === 'A') return { touched, ended: true };
      }
      if (touched.length >= TIMELINE_LIMITS.commits) return { touched, ended: false };
    }
  } catch (error) {
    if (signal.aborted) return { touched, ended: false };
    if (!(error instanceof SourceTreeError)) throw error;
    if (error.code === 'commit_not_found') return { touched, ended: false, failed: 'commit_missing' };
    if (error.code === 'git_failed') return { touched, ended: false, failed: 'history_unavailable' };
    throw error;
  }
  return { touched, ended: true };
}

/** The commits whose parents a shallow clone does not have: git shows each of their files as added. */
async function edges(tree: RuleTree): Promise<ReadonlySet<string>> {
  const { commonDir } = await tree.identity();
  try {
    return new Set(fs.readFileSync(path.join(commonDir, 'shallow'), 'utf8').split('\n').filter(Boolean));
  } catch {
    return new Set();
  }
}

/** The keys of a concept that are one part of an answer. Every other key is `other_keys`. */
const PARTS: Readonly<Record<string, RuleKey>> = {
  status: 'status',
  verified: 'approval',
  'x-atlas-approval': 'approval',
  'x-atlas-check': 'check',
  'x-atlas-approved-way': 'approved_way',
  'x-atlas-platforms': 'platforms',
  sources: 'sources',
  generated: 'generated',
  'x-atlas-profile': 'profile',
  'x-atlas-confirmation': 'confirmation',
};

const partOf = (key: string): RuleKey => (Object.hasOwn(PARTS, key) ? (PARTS[key] as RuleKey) : key.startsWith('x-atlas-lifecycle') ? 'lifecycle' : 'other_keys');

const spaced = (value: unknown): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

/** What differs between two versions. Null: there was no file, so nothing is taken as read without its key. */
function differenceOf(before: Concept | null, after: Concept | null): { readonly keys: readonly RuleKey[]; readonly words: boolean } {
  const read = (concept: Concept | null): Readonly<Record<string, unknown>> => concept?.frontmatter ?? {};
  const [one, two] = [read(before), read(after)];
  const both = before !== null && after !== null;
  // The type and the title are no part of their own: the title is words.
  const names = [...new Set([...Object.keys(one), ...Object.keys(two)])].filter((key) => key !== 'title' && (both || key !== 'type'));
  // A file without `status` is stable.
  const value = (of: Readonly<Record<string, unknown>>, key: string): unknown => (key === 'status' && both ? (of[key] ?? 'stable') : of[key]);
  const keys = new Set(names.filter((key) => !isDeepStrictEqual(value(one, key), value(two, key))).map(partOf));
  const words = spaced(one['title']) !== spaced(two['title']) || spaced(before?.body) !== spaced(after?.body);
  return { keys: [...keys].sort(), words };
}

/** The changes of one page, each version read by one batch of git. */
async function changesOf(tree: RuleTree, page: readonly Touched[], shallow: ReadonlySet<string>): Promise<RuleChange[]> {
  const wanted = [...new Set(page.flatMap((each) => [each.before, each.after]).filter((oid) => oid !== null))];
  const blobs = wanted.length === 0 ? new Map<string, Uint8Array | null>() : (await tree.readBlobs(wanted, { maxBlobBytes: CONCEPT_MAX_BYTES })).blobs;
  /** Null: there is no file. Undefined: the version does not read. */
  const version = (oid: string | null): Concept | null | undefined => {
    if (oid === null) return null;
    const bytes = blobs.get(oid);
    if (bytes === undefined || bytes === null) return undefined;
    const concept = parseConcept(new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes));
    return 'error' in concept ? undefined : concept;
  };
  return page.map(({ id: commit, date, subject, before, after, file }) => {
    const unknown = { commit, date, subject, keys: null, words: null };
    // At the edge of a shallow clone the file may be older than the commit that seems to add it.
    if (shallow.has(commit)) return unknown;
    const [one, two] = [version(before), version(after)];
    const marked = file === undefined ? {} : { file };
    if (two === undefined) return { ...unknown, ...marked, unreadable: true };
    if (one === undefined) return { ...unknown, ...marked };
    try {
      return { commit, date, subject, ...differenceOf(one, two), ...marked };
    } catch {
      // A structure that holds itself cannot be compared.
      return { ...unknown, ...marked, unreadable: true };
    }
  });
}

/** How the working tree and git's index stand to the last commit for the file of the question. */
async function working({ tree, root }: Subject, file: string, committed: string | undefined): Promise<{ readonly uncommitted: boolean; readonly gap?: 'uncommitted_changes' | 'not_in_working_tree' }> {
  const [hashed, index] = await Promise.all([tree.hashPaths(root, [file]), tree.listStaged(root)]);
  const disk = hashed.files.get(file);
  const staged = index.entries.get(file);
  if (committed !== undefined && hashed.diagnostics.some((note) => note.code === 'missing_on_disk')) return { uncommitted: true, gap: 'not_in_working_tree' };
  const changed = index.conflicted.includes(file) || staged !== committed || (disk !== undefined && disk !== committed);
  return changed ? { uncommitted: true, gap: 'uncommitted_changes' } : { uncommitted: false };
}

/** Why a file that no commit has gives no list: git ignores it, or it is not committed yet. */
async function neverCommitted({ tree, root, path: file, holds }: Subject): Promise<RuleHistory> {
  const ignored = fs.existsSync(path.join(root, file)) && !(await tree.unignoredPaths(root, [file])).has(file);
  return notKnown(gap(ignored ? 'rule_ignored' : 'rule_not_committed', file), holds, ignored ? { path: file } : { path: file, uncommitted: true });
}

async function historyOf(deps: RuleDeps, subject: Subject, question: RuleQuestion, signal: AbortSignal): Promise<RuleAnswer> {
  const { tree, head, path: file, target, draft, holds } = subject;
  const asked = hashOf([deps.repository, question.worktree, question.rule]);
  const list = hashOf([file]);
  const cursor = question.cursor === undefined ? undefined : decodeCursor(question.cursor);
  if (question.cursor !== undefined && (cursor === undefined || cursor.q !== asked || cursor.l !== list || (await tree.resolveCommit(cursor.c)) !== cursor.c)) {
    return { refused: 'bad_cursor' };
  }
  const commit = cursor?.c ?? head;
  if (commit === null) return neverCommitted(subject);

  const filesOf = async (of: string): Promise<ReadonlyMap<string, string>> => new Map((await tree.listTree(of)).entries.map((entry) => [entry.path, entry.oid]));
  const held = await filesOf(commit);
  const found = await walked(subject, commit, target !== null && held.has(target), signal);
  if (found.touched.length === 0) {
    if (question.cursor !== undefined) return { refused: 'bad_cursor' };
    if (found.failed !== undefined) return notKnown(gap(found.failed, file), holds, { path: file });
    return found.ended ? neverCommitted(subject) : notKnown(gap('history_cut', file), holds, { path: file });
  }
  const offset = cursor?.n ?? 0;
  if (offset >= found.touched.length) return { refused: 'bad_cursor' };

  const shallow = await edges(tree);
  const page = found.touched.slice(offset, offset + PAGE_COMMITS);
  const changes = await changesOf(tree, page, shallow);
  const state = await working(subject, file, (head === null || head === commit ? held : await filesOf(head)).get(file));

  const gaps: HistoryGap[] = [];
  if (file === draft) gaps.push(gap('rule_is_draft', file));
  for (const change of changes) {
    if (shallow.has(change.commit)) continue;
    if (change.keys === null) gaps.push(gap('rule_unread', change.commit));
    else if (change.keys.length === 0 && change.words === false) gaps.push(gap('rule_same', change.commit));
  }
  if (state.gap !== undefined) gaps.push(gap(state.gap, file));
  // A merge commit can change a file as no commit of the list did.
  const newest = found.touched[0] as Touched;
  if (held.get(newest.path) !== (newest.after ?? undefined)) gaps.push(gap('merges_not_listed', newest.path));
  if (found.failed !== undefined) gaps.push(gap(found.failed, file));
  if (!found.ended) gaps.push(gap('history_cut', file));
  if (shallow.size > 0) gaps.push(gap('shallow_clone', file));

  return {
    path: file,
    holds,
    uncommitted: state.uncommitted,
    changes,
    total: found.ended ? found.touched.length : null,
    gaps,
    after(shown) {
      const next = offset + shown;
      return next >= found.touched.length ? undefined : encodeCursor({ v: 1, q: asked, l: list, c: commit, n: next });
    },
  };
}

async function answered(deps: RuleDeps, question: RuleQuestion, signal: AbortSignal): Promise<RuleAnswer> {
  const { worktree, rule } = question;
  const tree = deps.tree.during({ signal });
  let subject: Subject | RuleHistory;
  if ((RULE_IDS as readonly string[]).includes(rule)) {
    subject = notKnown(gap('rule_builtin', rule, RULE_TEXTS.builtin_version.replace('{version}', deps.version)));
  } else if (rule === PROFILE_RULE) {
    subject = await profileSubject(deps, tree, worktree);
  } else {
    // The id is only looked for among the files that the bundles list: it is never made into a path.
    const named = ruleName(rule);
    if (named === undefined) subject = notKnown(gap('rule_not_found', rule));
    else subject = named.scope === 'shared' ? await sharedSubject(deps, signal, named, rule) : await repositorySubject(tree, worktree, named, rule);
  }
  // Where there is no list, no cursor names a page of it.
  if ('gaps' in subject) return question.cursor === undefined ? subject : { refused: 'bad_cursor' };
  return historyOf(deps, subject, question, signal);
}

/** The history of the rule, under a deadline: what Atlas has not read by then, it says it does not give. */
export async function ruleHistory(deps: RuleDeps, question: RuleQuestion): Promise<RuleAnswer> {
  const signal = AbortSignal.timeout(DEADLINE_MS);
  try {
    return await answered(deps, question, signal);
  } catch (error) {
    if (!signal.aborted) throw error;
    return notKnown(gap('history_cut', question.rule));
  }
}
