/**
 * The check of a diff (RULE-06, RULE-08, GUIDE-13; D-02, D-11, D-40, D-50, D-51; plan 05-31): the one function behind
 * `ask check`, the command line, the commit hook and CI. It compares a staged change, a branch or the working tree with
 * a commit, hands the changed files to the same judgement as the edit hook, in the full lane, and says what could not be
 * judged. It changes nothing: no ledger counts it and nothing is written to the repository.
 *
 * Blob ids are compared first and only what differs is read. A file that was not read is named, and its rules are
 * unchecked: a check never calls clean what it did not look at.
 */
import path from 'node:path';

import type { CommandRunner } from '../command-runner/index.ts';
import type { DegradedCode } from '../facts/index.ts';
import { VERDICT_MAX_BREAKS, blockVerdict, judgementContext, report, verdictBreak } from '../guide/index.ts';
import type { JudgedBreak, Verdict, VerdictBreak } from '../guide/index.ts';
import { isCodeFile } from '../rulebook/index.ts';
import type { FileChange, LintPort, ProfileReading } from '../rulebook/index.ts';
import { SOURCE_TREE_CODES, SourceTreeError } from '../source-tree/index.ts';
import type { SourceTree } from '../source-tree/index.ts';
import { factsRange } from './facts.ts';
import type { FactsKeeper } from './facts.ts';
import { fromRoot } from './guide.ts';
import { guardLinterPort } from './linter-config.ts';
import { LINTER_PROVIDER, createLinterPort } from './linter.ts';
import { projectFs } from './profile.ts';
import type { Resolved } from './route.ts';
import type { HostRulebook } from './rulebook.ts';
import type { RuleSets, SourceFailure } from './rules.ts';

/** The most changed code files one check reads; the others are unchecked with `file_too_large`. */
export const CHECK_MAX_FILES = 5000;
/** The most files `not_read` names; its `count` has all of them. */
const NAMED_MAX = 50;
/** How many blobs one read of git asks for. */
const BATCH = 200;

export type CheckMode =
  /** What is staged against HEAD. `indexFile`: another index of the worktree, as a commit hook is given one. */
  | { readonly staged: true; readonly indexFile?: string }
  /** The merge base with `base` against HEAD, or against the working tree when `worktree` is set. */
  | { readonly base: string; readonly worktree?: true }
  /** The working tree against HEAD. */
  | { readonly worktree: true };

export interface CheckInput {
  readonly repo: Resolved;
  readonly mode: CheckMode;
  /** Which door the check came through. It never changes which rules are judged, only the linter's condition (D-51). */
  readonly askedThrough: 'ask' | 'command';
  /** Report only these files, from the worktree root. The whole diff is judged all the same. */
  readonly paths?: readonly string[];
  /** An absolute folder in place of the shared rules folder, for this check only. */
  readonly rulesDir?: string;
  /** List the older breaks, not only their number (D-40). */
  readonly includeOlder?: boolean;
}

/** What a host composes a check from. */
export interface CheckDeps {
  readonly rulebook: Pick<HostRulebook, 'judgeChanges'>;
  readonly ruleSets: Pick<RuleSets, 'viewOf'>;
  readonly facts: Pick<FactsKeeper, 'ready' | 'lastReport' | 'wantTypes' | 'typesReady'>;
  /** The profile as it stands. Null: it can not be read. */
  readonly readingOf: (repo: Resolved) => Promise<ProfileReading | null>;
  readonly makeTree: (repoDir: string) => SourceTree;
  /** What starts the linter worker. */
  readonly runner: () => CommandRunner;
  /** The providers the person turned off. */
  readonly disabled: readonly string[];
  /** Test seam for {@link CHECK_MAX_FILES}. */
  readonly maxFiles?: number;
}

export interface ApprovalNote {
  readonly kind: 'rule' | 'checklist' | 'profile' | 'exception' | 'lowering';
  readonly path: string;
  readonly by: string | null;
  readonly state: 'new' | 'renewed' | 'missing' | 'outdated' | 'removed';
}

/** Why a file of the diff was not read. */
export type NotReadWhy = 'merge_conflict' | 'too_large' | 'unreadable' | 'over_the_file_limit';

export interface CheckResult {
  /** `nothing_checked` alone is the D-11 failure: rules apply and none of them could be decided. */
  readonly outcome: 'no_rule_applies' | 'nothing_checked' | 'checked';
  readonly verdict: Verdict;
  /** The breaks in touched files that were there before the change (D-40). */
  readonly older: { readonly count: number; readonly breaks?: readonly VerdictBreak[] };
  readonly checked: number;
  readonly unchecked: readonly NonNullable<Verdict['unchecked']>[number][];
  readonly enforcing: boolean;
  /** The commit the old side was read from, null before the first commit, and how many files differ. */
  readonly compared: { readonly base: string | null; readonly files: number; readonly no_common_commit?: true };
  readonly approvals: readonly ApprovalNote[];
  readonly failures: readonly SourceFailure[];
  /** The files of the diff that were not read. Absent when every one was. */
  readonly not_read?: { readonly count: number; readonly files: readonly { readonly path: string; readonly why: NotReadWhy }[] };
}

/** A check that was asked for wrongly. `code` is the one of the request's error. */
export class CheckRefused extends Error {
  readonly code: 'invalid_args';

  constructor(message: string) {
    super(message);
    this.name = 'CheckRefused';
    this.code = 'invalid_args';
  }
}

/** Code unit order, which no locale changes. */
const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const ignore = (): void => {};

/** The two sides of a diff: the blob id of each file, and what of the new side could not be listed as a file. */
interface Sides {
  readonly base: string | null;
  readonly noCommonCommit: boolean;
  readonly before: ReadonlyMap<string, string>;
  readonly after: ReadonlyMap<string, string>;
  readonly conflicted: ReadonlySet<string>;
  readonly unlisted: ReadonlySet<string>;
}

/** A commit the caller named. Its text reaches git only through `resolveCommit`; every other call gets a full id. */
async function commitOf(tree: SourceTree, named: string): Promise<string> {
  try {
    const found = await tree.resolveCommit(named);
    if (found !== null) return found;
  } catch (error) {
    if (!(error instanceof SourceTreeError) || error.code !== 'invalid_argument') throw error;
  }
  throw new CheckRefused('base names no commit of this repository.');
}

async function filesOf(tree: SourceTree, commit: string | null): Promise<Map<string, string>> {
  if (commit === null) return new Map();
  return new Map((await tree.listTree(commit)).entries.map(({ path: file, oid }) => [file, oid]));
}

/**
 * The files of the working tree. The snapshot leaves out what the index does not hold, such as a tracked file under an
 * output folder, so every other path of the old side and of the index is looked at by name.
 */
async function workingFiles(tree: SourceTree, worktree: string, before: ReadonlyMap<string, string>) {
  const [taken, staged] = await Promise.all([tree.snapshot(worktree), tree.listStaged(worktree)]);
  const others = [...new Set([...before.keys(), ...staged.entries.keys()])].filter((file) => !taken.files.has(file));
  const more = await tree.hashPaths(worktree, others);
  const unlisted = [...taken.diagnostics, ...more.diagnostics]
    .filter(({ code }) => code === SOURCE_TREE_CODES.unhashablePath)
    .flatMap(({ subject }) => (subject === undefined ? [] : [subject]));
  return { after: new Map([...taken.files, ...more.files]), conflicted: new Set(staged.conflicted), unlisted: new Set(unlisted) };
}

async function sidesOf(tree: SourceTree, worktree: string, mode: CheckMode): Promise<Sides> {
  const head = await tree.resolveCommit('HEAD');
  let base = head;
  let noCommonCommit = false;
  if ('base' in mode) {
    const given = await commitOf(tree, mode.base);
    const common = head === null ? null : await tree.mergeBase(given, head);
    base = common ?? given;
    noCommonCommit = common === null;
  }
  const before = await filesOf(tree, base);
  const none: ReadonlySet<string> = new Set();
  if ('staged' in mode) {
    try {
      const staged = await tree.listStaged(worktree, mode.indexFile === undefined ? {} : { indexFile: mode.indexFile });
      return { base, noCommonCommit, before, after: staged.entries, conflicted: new Set(staged.conflicted), unlisted: none };
    } catch (error) {
      if (!(error instanceof SourceTreeError) || error.code !== 'invalid_argument') throw error;
      throw new CheckRefused('index_file is not an index of this worktree.');
    }
  }
  if ('base' in mode && mode.worktree !== true) {
    return { base, noCommonCommit, before, after: await filesOf(tree, head), conflicted: none, unlisted: none };
  }
  return { base, noCommonCommit, before, ...(await workingFiles(tree, worktree, before)) };
}

/**
 * The files among `files` that were renamed without a change: the old path by the new one. What such a file held is not
 * new at its new path, whatever else the diff adds (D-02). A renamed file that also changed is counted with the rest.
 */
function renamesOf({ before, after }: Sides, files: readonly string[]): ReadonlyMap<string, string> {
  const gone = new Map<string, string[]>();
  for (const file of files) {
    const id = before.get(file);
    if (id !== undefined && !after.has(file)) gone.set(id, [...(gone.get(id) ?? []), file]);
  }
  const renames = new Map<string, string>();
  for (const file of files) {
    const id = after.get(file);
    if (id === undefined || before.has(file)) continue;
    const from = gone.get(id)?.shift();
    if (from !== undefined) renames.set(file, from);
  }
  return renames;
}

/** A text, or why there is none. `null`: the file is not there on that side. */
type Text = { readonly text: string | null } | { readonly why: 'too_large' | 'unreadable' };

const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

/** The texts of the blobs with `ids`. */
async function blobTexts(tree: SourceTree, ids: readonly string[]): Promise<Map<string, Text>> {
  const texts = new Map<string, Text>();
  for (let at = 0; at < ids.length; at += BATCH) {
    const { blobs, diagnostics } = await tree.readBlobs(ids.slice(at, at + BATCH));
    const large = new Set(diagnostics.filter(({ code }) => code === SOURCE_TREE_CODES.sourceTooLarge).map(({ subject }) => subject));
    for (const [id, bytes] of blobs) {
      texts.set(id, bytes !== null ? { text: decoder.decode(bytes) } : { why: large.has(id) ? 'too_large' : 'unreadable' });
    }
  }
  return texts;
}

interface Changes {
  readonly changes: readonly FileChange[];
  /** The code files that were not read, by path. */
  readonly unread: ReadonlyMap<string, NotReadWhy>;
}

/**
 * The changed code files with both texts. `renames` names the path a file had before. `worktree`: the new texts are read
 * from the disk, not from blobs.
 */
async function changesOf(
  repo: Resolved,
  tree: SourceTree,
  sides: Sides,
  files: readonly string[],
  renames: ReadonlyMap<string, string>,
  worktree: boolean,
): Promise<Changes> {
  const beforeOf = (file: string): string | undefined => sides.before.get(renames.get(file) ?? file);
  const ids = files.flatMap((file) => [beforeOf(file), ...(worktree ? [] : [sides.after.get(file)])]).filter((id) => id !== undefined);
  const texts = await blobTexts(tree, [...new Set(ids)]);
  const blob = (id: string | undefined): Text => (id === undefined ? { text: null } : (texts.get(id) ?? { why: 'unreadable' }));
  const disk = projectFs(repo);
  const onDisk = async (file: string): Promise<Text> => {
    if (!sides.after.has(file)) return { text: null };
    const read = await disk.readText(file);
    if (read.kind === 'ok') return { text: read.text };
    if (read.kind === 'missing') return { text: null };
    return { why: read.kind === 'too_large' ? 'too_large' : 'unreadable' };
  };
  const changes: FileChange[] = [];
  const unread = new Map<string, NotReadWhy>();
  for (const file of files) {
    const before = blob(beforeOf(file));
    const after = worktree ? await onDisk(file) : blob(sides.after.get(file));
    if ('why' in after) unread.set(file, after.why);
    else if ('why' in before) unread.set(file, before.why);
    else changes.push({ path: file, before: before.text, after: after.text });
  }
  return { changes, unread };
}

/** The linter runs of each repository, one after the other: a second check waits and does not start its own beside it. */
const linting = new Map<string, Promise<void>>();

function oneAtATime(repository: string, port: LintPort): LintPort {
  return (request) => {
    const turn = (linting.get(repository) ?? Promise.resolve()).then(() => port(request));
    const settled = turn.then(ignore, ignore);
    linting.set(repository, settled);
    void settled.then(() => {
      if (linting.get(repository) === settled) linting.delete(repository);
    });
    return turn;
  };
}

/**
 * The project's linter for this check, behind the condition on its config files (D-51). Turned off by the person, it
 * answers so without anything being compared.
 */
function linterFor(input: CheckInput, deps: CheckDeps, tree: SourceTree): LintPort {
  const repoDir = input.repo.worktree;
  const port = createLinterPort({ runner: deps.runner(), disabled: deps.disabled, repoDir });
  if (deps.disabled.includes(LINTER_PROVIDER)) return port;
  return oneAtATime(input.repo.identity.storeId, guardLinterPort(port, { askedThrough: input.askedThrough, sourceTree: tree, repoDir }));
}

/** Wait for the facts the judgement needs: each is built once, and a failed build is not repeated. */
async function factsFor(repo: Resolved, reading: ProfileReading, deps: CheckDeps): Promise<readonly SourceFailure[]> {
  const range = factsRange(reading);
  const state = range === null ? 'ready' : await deps.facts.ready(range);
  deps.facts.wantTypes(repo, reading);
  await deps.facts.typesReady();
  return state === 'missing' ? (deps.facts.lastReport()?.failed ?? []).map(({ source, reason }) => ({ source, reason })) : [];
}

/** The one place the outcome of a check is decided, from the final lists. */
const outcomeOf = (checked: readonly string[], unchecked: CheckResult['unchecked']): CheckResult['outcome'] => {
  if (checked.length > 0) return 'checked';
  return unchecked.length > 0 ? 'nothing_checked' : 'no_rule_applies';
};

const WHY: Readonly<Record<NotReadWhy, string>> = {
  merge_conflict: 'a merge conflict',
  too_large: 'too large',
  unreadable: 'unreadable',
  over_the_file_limit: 'over the number of files one check reads',
};

/** A path may hold a line break, so it can not pose as a line of Atlas's own. */
const oneLine = (value: string): string => value.replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, ' ');

function notReadLine({ count, files }: NonNullable<CheckResult['not_read']>): string {
  const named = files.map((file) => `${oneLine(file.path)} (${WHY[file.why]})`).join(', ');
  return `Not checked, ${String(count)} ${count === 1 ? 'file' : 'files'}: ${named}.`;
}

interface Told {
  readonly breaks: readonly JudgedBreak[];
  readonly advice: readonly JudgedBreak[];
  readonly unchecked: CheckResult['unchecked'];
  readonly checked: readonly string[];
  readonly reading: ProfileReading;
  readonly files: number;
  readonly notRead: CheckResult['not_read'];
}

/** The verdict of a check. A check counts no redirect, so a break is always a redirect and never an escalation. */
function verdictOf({ breaks, advice, unchecked, checked, reading, files, notRead }: Told): Verdict {
  const profile = { status: reading.status, advising_only: reading.advising_only };
  const block = blockVerdict({ breaks, repeatsOf: () => 0, profile, unchecked, advice, checked });
  if (block !== undefined) return block;
  const outcome = outcomeOf(checked, unchecked);
  const degraded: DegradedCode[] = [
    ...(outcome === 'no_rule_applies' ? (['no_rules'] as const) : []),
    ...(reading.status === 'unconfirmed' ? (['profile_unconfirmed'] as const) : []),
  ];
  const lines = [
    judgementContext({ advice, unchecked }),
    notRead === undefined ? undefined : notReadLine(notRead),
    files === 0 ? 'No file changed.' : outcome === 'no_rule_applies' ? 'No Atlas rule applies to this change.' : undefined,
  ].filter((line) => line !== undefined);
  return {
    kind: 'proceed',
    ...(lines.length === 0 ? {} : { context: lines.join('\n') }),
    ...(degraded.length === 0 ? {} : { degraded }),
    ...report({ advice, unchecked, checked }),
    // Where nothing blocks, the new breaks are advice, and they are listed as fully as breaks are.
    ...(advice.length === 0 ? {} : { advice: advice.slice(0, VERDICT_MAX_BREAKS).map(verdictBreak) }),
    profile,
  };
}

/** What one change is judged to be. Refused requests throw {@link CheckRefused}. */
export async function runCheck(input: CheckInput, deps: CheckDeps): Promise<CheckResult> {
  const { repo, mode, rulesDir } = input;
  if (rulesDir !== undefined && !path.isAbsolute(rulesDir)) throw new CheckRefused('rules_dir must be an absolute folder.');
  // A tree of the checked worktree, so that a commit named from HEAD is this worktree's.
  const tree = deps.makeTree(repo.worktree);
  const sides = await sidesOf(tree, repo.worktree, mode);

  const differs = (file: string): boolean =>
    sides.conflicted.has(file) || sides.unlisted.has(file) || sides.before.get(file) !== sides.after.get(file);
  const changed = [...new Set([...sides.before.keys(), ...sides.after.keys(), ...sides.conflicted, ...sides.unlisted])].filter(differs).sort(order);
  const named = input.paths === undefined ? undefined : new Set(fromRoot(repo, repo.worktree, input.paths));
  const reported = named === undefined ? changed : changed.filter((file) => named.has(file));

  const reading = (await deps.readingOf(repo)) ?? { status: 'unconfirmed', advising_only: true, reason: 'unreadable' };
  // The whole diff is judged, since a use that moved counts where it was. With no named code file nothing is.
  const code = reported.some(isCodeFile) ? changed.filter(isCodeFile) : [];
  const sound = code.filter((file) => !sides.conflicted.has(file) && !sides.unlisted.has(file));
  const renames = renamesOf(sides, sound);
  const moved = new Set(renames.values());
  const listed = sound.filter((file) => !moved.has(file));
  const max = deps.maxFiles ?? CHECK_MAX_FILES;
  const { changes, unread } = await changesOf(repo, tree, sides, listed.slice(0, max), renames, !('staged' in mode) && 'worktree' in mode);

  const why = new Map<string, NotReadWhy>(unread);
  for (const file of sides.unlisted) why.set(file, 'unreadable');
  for (const file of sides.conflicted) why.set(file, 'merge_conflict');
  for (const file of listed.slice(max)) why.set(file, 'over_the_file_limit');
  const codeWith = (...whys: readonly NotReadWhy[]): string[] => [...why].filter(([file, reason]) => isCodeFile(file) && whys.includes(reason)).map(([file]) => file);
  const unreadNamed = [...why].filter(([file]) => named === undefined || named.has(file)).sort(([a], [b]) => order(a, b));
  const notRead =
    unreadNamed.length === 0
      ? undefined
      : { count: unreadNamed.length, files: unreadNamed.slice(0, NAMED_MAX).map(([file, reason]) => ({ path: file, why: reason })) };

  const factFailures = changes.length === 0 ? [] : await factsFor(repo, reading, deps);
  const view = deps.ruleSets.viewOf({
    ...(rulesDir === undefined ? {} : { sharedDir: rulesDir }),
    ...('base' in mode && sides.base !== null ? { committed: sides.base } : {}),
  });
  const held = await view.forRepository(repo);
  const judged = await deps.rulebook.judgeChanges(repo, changes, reading, 'full', {
    lint: linterFor(input, deps, tree),
    tooLarge: codeWith('too_large', 'over_the_file_limit'),
    unparsed: codeWith('merge_conflict', 'unreadable'),
    ruleSets: { forRepository: () => Promise.resolve(held) },
  });

  const reports = (broken: JudgedBreak): boolean => named === undefined || (broken.target !== undefined && named.has(broken.target));
  const olderSet = new Set(judged.older ?? []);
  const older = (judged.older ?? []).filter(reports);
  const { unchecked, checked } = judged;
  const verdict = verdictOf({
    breaks: judged.breaks.filter(reports),
    advice: judged.advice.filter((each) => reports(each) && !olderSet.has(each)),
    unchecked,
    checked,
    reading,
    files: reported.length,
    notRead,
  });
  return {
    outcome: outcomeOf(checked, unchecked),
    verdict,
    older: { count: older.length, ...(input.includeOlder === true && older.length > 0 ? { breaks: older.map(verdictBreak) } : {}) },
    checked: checked.length,
    unchecked: [...unchecked],
    enforcing: !reading.advising_only,
    compared: { base: sides.base, files: reported.length, ...(sides.noCommonCommit ? { no_common_commit: true } : {}) },
    approvals: [],
    failures: [...held.failures, ...factFailures],
    ...(notRead === undefined ? {} : { not_read: notRead }),
  };
}
