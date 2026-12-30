/**
 * The commits that changed a file or a line range, newest first and across renames, from `git log` (HIST-04).
 *
 * `git log --follow` follows a copy as it follows a move, so a list of one file can go on into the past of a file that is
 * still there. Where a commit of the list does not have the path, the list is looked at once more and ends at the commit
 * that began the file. A file that a commit moves is gone in that commit, and it is followed, also where the commit leaves
 * a second file that is nearly equal to it. Where git takes the past of a file that stays, and the same commit removes
 * another that is nearly equal, the list ends at that commit.
 *
 * Where that second look fails or can not be made, the list is what is certain of it, as a list that did not end: up to
 * the commit where the path begins, or the newest commit alone where that commit is not known.
 *
 * The arguments are the ones the Command Runner's gate allows, token by token. The formats hold the commit id, the
 * committer's date and the subject, set apart by NUL, so no name or address of a person reaches Atlas and no message can
 * break the parsing.
 *
 * A commit never changes, so an answer is kept in memory and given again without git. Nothing is written to disk. Two git
 * settings could still make the answer for one id change while a process lives: replace refs, which every history run
 * switches off, and the cut of a shallow clone, which a later fetch can move (the kept answer stays until the process
 * ends).
 */
import { LOG_FORMATS, gitSpec } from '../command-runner/index.ts';
import type { CommandResult, CommandRunner, CommandSpec, GitSpecOptions } from '../command-runner/index.ts';
import { SOURCE_TREE_CODES, SourceTreeError } from './types.ts';
import type { ListTreeResult, PastCommit, Timeline, TimelineQuestion } from './types.ts';
import { assertRepoRelative, isObjectId } from './validate.ts';

/**
 * `commits`: the most one question gives; a list of that length is asked at once and pages come from it without git.
 * `waitMs`: how long git may take for one question. `kept`: how many answers are kept, the one used longest ago first out.
 */
export const TIMELINE_LIMITS = { commits: 1000, waitMs: 2000, kept: 500 } as const;

/** The flags every `log` of the gate starts with. */
const LOG_FLAGS = ['--no-ext-diff', '--no-textconv', '--no-show-signature', '--encoding=UTF-8'] as const;
/** The largest line number the gate takes. */
const LAST_LINE = 999_999_999;

const decoder = new TextDecoder();

/**
 * A `git log` in one of the gate's forms. A path is taken by its letters, and a replace ref of the repository does not
 * change what a commit id shows.
 */
export function historySpec(
  format: keyof typeof LOG_FORMATS,
  form: readonly string[],
  options: Pick<GitSpecOptions, 'worktree' | 'env' | 'timeoutMs' | 'maxStdoutBytes'>,
): CommandSpec {
  return gitSpec(['log', ...LOG_FLAGS, `--format=${LOG_FORMATS[format]}`, ...form], {
    ...options,
    env: { ...options.env, GIT_LITERAL_PATHSPECS: '1', GIT_NO_REPLACE_OBJECTS: '1' },
  });
}

/** What a history read rejects with once the look it belongs to is over. */
export const lookIsOver = (): SourceTreeError => new SourceTreeError('git_failed', 'the look at the working tree is over');

/** What a run that did not end well said of itself. */
export function historyFailure(result: CommandResult): SourceTreeError {
  const why =
    result.denied?.message ??
    result.spawnError?.message ??
    (result.timedOut ? 'timed out' : result.truncated ? 'output exceeded its cap' : decoder.decode(result.stderr).trim());
  return new SourceTreeError('git_failed', `git log failed: ${why || `exit ${String(result.exitCode)}`}`);
}

export const commitNotFound = (commit: string): SourceTreeError =>
  new SourceTreeError(SOURCE_TREE_CODES.commitNotFound, `commit ${commit.slice(0, 64)} is not available in this repository`);

/** git itself refused (128), and not because the run was stopped, late or too long. */
export const gitRefused = (result: CommandResult): boolean => result.exitCode === 128 && !result.timedOut && !result.truncated;

/** Refuses, before git starts, a question that git could read as something else. The real tree and the fake share it. */
export function assertTimelineQuestion({ commit, path, span, limit }: TimelineQuestion): void {
  const refuse = (why: string): never => {
    throw new SourceTreeError('invalid_argument', why);
  };
  if (!isObjectId(commit)) refuse('a history is asked at a full commit id');
  assertRepoRelative([path]);
  if (!Number.isInteger(limit) || limit < 1 || limit > TIMELINE_LIMITS.commits) refuse(`a limit is a whole number from 1 to ${String(TIMELINE_LIMITS.commits)}`);
  if (span === undefined) return;
  const { start, end } = span;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > LAST_LINE) {
    refuse('a span is two line numbers, the first not after the second');
  }
}

/** The records of the `timeline` format: `id NUL date NUL subject NUL`, then a line feed. A cut record is an error. */
function parseTimeline(text: string): PastCommit[] {
  if (text === '') return [];
  const malformed = (): SourceTreeError => new SourceTreeError('git_failed', 'git log output is malformed');
  const fields = text.split('\0');
  if (fields.length % 3 !== 1 || fields.at(-1) !== '\n') throw malformed();
  const commits: PastCommit[] = [];
  for (let at = 0; at + 1 < fields.length; at += 3) {
    const first = fields[at] as string;
    // The line feed that ended the record before stands in front of every id but the first.
    const id = at === 0 ? first : first.slice(1);
    const date = fields[at + 1] as string;
    if ((at > 0 && !first.startsWith('\n')) || !isObjectId(id) || date === '') throw malformed();
    commits.push({ id, date, subject: fields[at + 2] as string });
  }
  return commits;
}

type Read = (signal: AbortSignal, notKept: () => void) => Promise<Timeline>;

/** The kept answers of one repository, and the questions that are running. */
export interface TimelineStore {
  /**
   * The answer of `key`: the kept one, the running one, or the one `read` gives. `signal` is the caller's own. `read` gets
   * another, which is raised only when every caller that waits has stopped; only an answer it gives without that is kept,
   * and none that it calls `notKept` for, so that the next question reads again.
   */
  ask(key: string, signal: AbortSignal | undefined, read: Read): Promise<Timeline>;
}

interface Flight {
  readonly stop: AbortController;
  readonly answer: Promise<Timeline>;
  waiting: number;
}

export function createTimelineStore(): TimelineStore {
  /** In the order of last use: the first key is the one used longest ago. */
  const kept = new Map<string, Timeline>();
  const running = new Map<string, Flight>();

  function keep(key: string, answer: Timeline): void {
    kept.delete(key);
    kept.set(key, answer);
    if (kept.size > TIMELINE_LIMITS.kept) kept.delete(kept.keys().next().value as string);
  }

  function start(key: string, read: Read): Flight {
    const stop = new AbortController();
    let keeping = true;
    const forget = (): void => {
      if (running.get(key)?.stop === stop) running.delete(key);
    };
    const answer = read(stop.signal, () => {
      keeping = false;
    }).then(
      (found) => {
        forget();
        if (keeping && !stop.signal.aborted) keep(key, found);
        return found;
      },
      (error: unknown) => {
        forget();
        throw error;
      },
    );
    const flight: Flight = { stop, answer, waiting: 0 };
    running.set(key, flight);
    return flight;
  }

  return {
    ask(key, signal, read) {
      if (signal?.aborted === true) return Promise.reject(lookIsOver());
      const found = kept.get(key);
      if (found !== undefined) {
        keep(key, found);
        return Promise.resolve(found);
      }
      const flight = running.get(key) ?? start(key, read);
      flight.waiting += 1;
      // A caller without a signal never leaves, so the run of a question it shares is never stopped.
      if (signal === undefined) return flight.answer;
      return new Promise<Timeline>((resolve, reject) => {
        const leave = (): void => {
          flight.waiting -= 1;
          if (flight.waiting > 0) {
            reject(lookIsOver());
            return;
          }
          // The last one who waited: end git, let no later question join this run, and answer once the run is over.
          if (running.get(key) === flight) running.delete(key);
          flight.stop.abort();
          const over = (): void => reject(lookIsOver());
          flight.answer.then(over, over);
        };
        signal.addEventListener('abort', leave, { once: true });
        flight.answer.then(
          (answer) => {
            signal.removeEventListener('abort', leave);
            resolve(answer);
          },
          (error: unknown) => {
            signal.removeEventListener('abort', leave);
            reject(error instanceof Error ? error : new Error(String(error)));
          },
        );
      });
    },
  };
}

/** What a timeline needs of the tree it belongs to. */
export interface TimelineSource {
  readonly runner: CommandRunner;
  /** The tenant's repository directory, the identity a run is on behalf of. */
  readonly repo: string;
  readonly env: Readonly<Record<string, string>> | undefined;
  readonly store: TimelineStore;
  /** The signal of the look this question belongs to. */
  readonly signal: AbortSignal | undefined;
  /** {@link SourceTree.listTree} and {@link SourceTree.hasObject} under `signal`, to tell why git refused. */
  entriesOf(commit: string, signal: AbortSignal): Promise<ListTreeResult>;
  holds(commit: string, signal: AbortSignal): Promise<boolean>;
  /** The bytes of a file of a commit; null where it is not there or too large to read. */
  bytesOf(commit: string, path: string, signal: AbortSignal): Promise<Uint8Array | null>;
  /** True when `commit` is not a merge and adds a file, a moved one too. */
  addsFile(commit: string, signal: AbortSignal): Promise<boolean>;
}

/**
 * git refuses a line range of a path that the commit does not have, where the form for one file prints nothing. Only that
 * refusal is an empty list, and it is told apart by the commit's tree, not by the words of git.
 */
async function explain(source: TimelineSource, question: TimelineQuestion, result: CommandResult, signal: AbortSignal): Promise<Timeline> {
  if (gitRefused(result)) {
    const { commit, path, span } = question;
    if (span !== undefined) {
      const { entries, diagnostics } = await source.entriesOf(commit, signal);
      const there = [...entries.map((entry) => entry.path), ...diagnostics.map((note) => note.subject ?? '')];
      if (!there.some((rel) => rel === path || rel.startsWith(`${path}/`))) return { commits: [], ended: true };
    } else if (!(await source.holds(commit, signal))) {
      throw commitNotFound(commit);
    }
  }
  throw historyFailure(result);
}

/** One `log` in the form for a file or a line range, and its records. */
async function logOf(
  source: TimelineSource,
  worktree: string,
  form: readonly string[],
  signal: AbortSignal,
): Promise<{ readonly result: CommandResult; readonly commits: PastCommit[] }> {
  const spec = historySpec('timeline', form, { worktree, env: source.env, timeoutMs: TIMELINE_LIMITS.waitMs });
  const result = await source.runner.run(spec, { repo: source.repo, signal });
  if (result.stopped === true) throw lookIsOver();
  return { result, commits: result.ok ? parseTimeline(decoder.decode(result.stdout)) : [] };
}

/** Longer than what `cat-file --batch-check` says of an object, or adds to a name that it does not find. */
const CHECK_LINE_BYTES = 128;

/** For each commit, whether it has a file at `path`. One run, however many commits are asked about. */
async function having(source: TimelineSource, worktree: string, commits: readonly PastCommit[], path: string, signal: AbortSignal): Promise<boolean[]> {
  const names = commits.map((commit) => `${commit.id}:${path}`);
  const spec = gitSpec(['cat-file', '--batch-check'], {
    worktree,
    env: { ...source.env, GIT_NO_REPLACE_OBJECTS: '1' },
    stdin: `${names.join('\n')}\n`,
    maxStdoutBytes: names.reduce((sum, name) => sum + Buffer.byteLength(name) + CHECK_LINE_BYTES, 0),
    timeoutMs: TIMELINE_LIMITS.waitMs,
  });
  const result = await source.runner.run(spec, { repo: source.repo, signal });
  if (result.stopped === true) throw lookIsOver();
  const lines = result.ok ? decoder.decode(result.stdout).split('\n').slice(0, -1) : [];
  if (lines.length !== names.length) throw new SourceTreeError('git_failed', `git cat-file failed: ${result.denied?.message ?? `exit ${String(result.exitCode)}`}`);
  // A line is `<id> <type> <size>`, or the name it was asked about and `missing`.
  return lines.map((line) => / blob [0-9]+$/.test(line));
}

/** The lines of a content as `-L` counts them. */
function lineCount(bytes: Uint8Array): number {
  let count = 0;
  for (let at = bytes.indexOf(10); at !== -1; at = bytes.indexOf(10, at + 1)) count += 1;
  return bytes.length > 0 && bytes[bytes.length - 1] !== 10 ? count + 1 : count;
}

/**
 * The answer for `found`, a `--follow` list: the commits that are of the file at `path` itself. git follows the lines of
 * a range through a move and not through a copy, so the range of the whole file, at the commit where the path begins,
 * tells how far back the file goes. It costs at most five runs: one `cat-file` over the commits of the list, and only
 * where one of them lacks the path, the two of a read, one `log` of the range and one of a single commit. A run that
 * fails does not fail the question, which git has answered: see `upTo`.
 */
async function ownPast(
  source: TimelineSource,
  worktree: string,
  { path, limit }: TimelineQuestion,
  found: readonly PastCommit[],
  signal: AbortSignal,
  notKept: () => void,
): Promise<Timeline> {
  const whole = (commits: readonly PastCommit[]): Timeline => ({ commits: commits.slice(0, limit), ended: commits.length <= limit });
  // The first `certain` commits, where Atlas can not tell how much of the rest is of this file.
  const upTo = (certain: number): Timeline => ({ commits: found.slice(0, Math.min(certain, limit)), ended: false });
  if (found.length < 2) return whole(found);
  // The newest commit is one of this path. More is certain once it is known where the path begins.
  let certain = 1;
  // The batch is one name on a line.
  if (/[\r\n]/.test(path)) return upTo(certain);
  try {
    const has = await having(source, worktree, found, path, signal);
    // Commits at the start of the list that lack the path removed it.
    const newest = has.indexOf(true);
    const lacking = newest === -1 ? -1 : has.indexOf(false, newest);
    if (lacking === -1) return whole(found);
    const begins = lacking - 1;
    const commit = (found[begins] as PastCommit).id;
    certain = lacking;

    const bytes = await source.bytesOf(commit, path, signal);
    // The path is there, so this is a file over the read cap.
    if (bytes === null) return upTo(certain);
    const lines = lineCount(bytes);
    // git pairs no empty file with another.
    if (lines === 0) return whole(found);
    const form = ['-n', String(limit + 1), '--no-patch', '-M', `-L1,${String(lines)}:${path}`, commit];
    const { result, commits: range } = await logOf(source, worktree, form, signal);
    if (!result.ok) throw historyFailure(result);
    // A range that is cut by the limit does not say where the file began.
    if (range.length === 0 || range.length > limit) return whole(found);

    // The oldest commit that both have. It is not the oldest of the range where git's two ways took two different files.
    const inRange = new Set(range.map((one) => one.id));
    const end = Math.max(begins, found.findLastIndex((one) => inRange.has(one.id)));
    if (end === found.length - 1) return whole(found);
    // A range also ends where all of its lines were added to a file that was there. Only a commit that adds a file begins
    // one; `begins` does, because the commit before it in the list lacks the path.
    if (end !== begins && !(await source.addsFile((found[end] as PastCommit).id, signal))) return whole(found);
    return whole(found.slice(0, end + 1));
  } catch (error) {
    if (signal.aborted) throw lookIsOver();
    if (!(error instanceof SourceTreeError)) throw error;
    notKept();
    return upTo(certain);
  }
}

async function read(
  source: TimelineSource,
  worktree: string,
  question: TimelineQuestion,
  signal: AbortSignal,
  notKept: () => void,
): Promise<Timeline> {
  const { commit, path, span, limit } = question;
  // Room for one commit more than the limit, so that the answer knows whether the history ended.
  const count = ['-n', String(limit + 1)];
  const form =
    span === undefined
      ? [...count, '--root', '--follow', commit, '--', path]
      : [...count, '--no-patch', '-M', `-L${String(span.start)},${String(span.end)}:${path}`, commit];
  const { result, commits: listed } = await logOf(source, worktree, form, signal);
  if (!result.ok) return explain(source, question, result, signal);
  // A line range does not follow a copy.
  if (span === undefined) return ownPast(source, worktree, question, listed, signal, notKept);
  return { commits: listed.slice(0, limit), ended: listed.length <= limit };
}

/** {@link SourceTree.timeline} of one tree. */
export async function timelineOf(source: TimelineSource, worktree: string, question: TimelineQuestion): Promise<Timeline> {
  assertTimelineQuestion(question);
  const { commit, path, span, limit } = question;
  const key = JSON.stringify([commit, path, span?.start ?? null, span?.end ?? null, limit]);
  return source.store.ask(key, source.signal, (signal, notKept) => read(source, worktree, question, signal, notKept));
}
