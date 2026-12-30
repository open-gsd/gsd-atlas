/**
 * The walk over past commits (HIST-04): every commit that is not a merge, newest first, with the blob ids of each file
 * before and after. The history answers, the commit cases and Replay read this walk and no other.
 *
 * git's output is read as a stream and taken apart at the NUL bytes, part by part, so no more than the commit that is
 * being read is held here, and the runner holds at most about 1 MiB that was not read yet. A commit is given when the
 * next one begins, or when git has ended well: a cut output never gives a commit with half its files.
 */
import type { CommandRunner } from '../command-runner/index.ts';
import { commitNotFound, gitRefused, historyFailure, historySpec, lookIsOver } from './timeline.ts';
import { SourceTreeError } from './types.ts';
import type { ChangedFile, WalkQuestion, WalkedCommit } from './types.ts';
import { isObjectId } from './validate.ts';

/** The largest number the gate takes after `-n`. */
const MOST_COMMITS = 999_999;
/** How much of git's output may wait for a caller that is slower than git; then git waits. */
const MOST_UNREAD_BYTES = 1024 * 1024;
/** The longest one field (a subject or a path) may be before the output is taken for broken. */
const MOST_FIELD_BYTES = 16 * 1024 * 1024;

/** `:<mode> <mode> <id> <id> <letter>`; git puts a line feed before the first record of a commit. */
const RAW_RECORD = /^\n?:([0-7]{6}) ([0-7]{6}) ([0-9a-f]{40}|[0-9a-f]{64}) ([0-9a-f]{40}|[0-9a-f]{64}) [A-Z]$/;
/** The modes of a file. The others are a link, a submodule, and `000000` for a side that does not exist. */
const FILE_MODE = /^100[0-7]{3}$/;

/** A leading U+FEFF is part of a name, not a mark to drop. */
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

/** Refuses, before git starts, a question that git could read as something else. The real tree and the fake share it. */
export function assertWalkQuestion({ commit, limit }: WalkQuestion): void {
  if (!isObjectId(commit)) throw new SourceTreeError('invalid_argument', 'a walk starts at a full commit id');
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > MOST_COMMITS)) {
    throw new SourceTreeError('invalid_argument', `a limit is a whole number from 1 to ${String(MOST_COMMITS)}`);
  }
}

const malformed = (): SourceTreeError => new SourceTreeError('git_failed', 'git log output is malformed or cut');

/**
 * Takes the output apart. For each commit: an empty field, the id, the date, the subject, then for each file a raw record
 * and its path.
 */
function createReader(): { take(chunk: Uint8Array): Generator<WalkedCommit>; end(): WalkedCommit | null } {
  let parts: Uint8Array[] = [];
  let held = 0;
  let expected: 'commit' | 'id' | 'date' | 'subject' | 'record' | 'path' = 'commit';
  let id = '';
  let date = '';
  let subject = '';
  let files: ChangedFile[] = [];
  let sides: Pick<ChangedFile, 'before' | 'after'> = { before: null, after: null };

  const current = (): WalkedCommit => ({ id, date, subject, files });

  /** One field. Returns the commit that it shows to be whole. */
  function read(field: string): WalkedCommit | null {
    switch (expected) {
      case 'commit':
        if (field !== '') throw malformed();
        expected = 'id';
        return null;
      case 'id':
        if (!isObjectId(field)) throw malformed();
        [id, files, expected] = [field, [], 'date'];
        return null;
      case 'date':
        if (field === '') throw malformed();
        [date, expected] = [field, 'subject'];
        return null;
      case 'subject':
        [subject, expected] = [field, 'record'];
        return null;
      case 'record': {
        if (field === '') {
          expected = 'id';
          return current();
        }
        const record = RAW_RECORD.exec(field);
        if (record === null) throw malformed();
        const [, oldMode, newMode, before, after] = record as unknown as [string, string, string, string, string];
        sides = { before: FILE_MODE.test(oldMode) ? before : null, after: FILE_MODE.test(newMode) ? after : null };
        expected = 'path';
        return null;
      }
      case 'path': {
        const { before, after } = sides;
        if (before !== null || after !== null) {
          files.push({ path: field, status: before === null ? 'A' : after === null ? 'D' : 'M', before, after });
        }
        expected = 'record';
        return null;
      }
    }
  }

  return {
    *take(chunk) {
      let at = 0;
      for (let nul = chunk.indexOf(0); nul !== -1; nul = chunk.indexOf(0, at)) {
        const last = chunk.subarray(at, nul);
        const field = decoder.decode(parts.length === 0 ? last : Buffer.concat([...parts, last]));
        parts = [];
        held = 0;
        at = nul + 1;
        const whole = read(field);
        if (whole !== null) yield whole;
      }
      if (at === chunk.length) return;
      // A copy, so that a long part is not held for the few bytes of a field that goes on. Not `slice`: of a Buffer it is a view.
      parts.push(new Uint8Array(chunk.subarray(at)));
      held += chunk.length - at;
      if (held > MOST_FIELD_BYTES) throw malformed();
    },
    end() {
      if (parts.length > 0 || (expected !== 'record' && expected !== 'commit')) throw malformed();
      return expected === 'record' ? current() : null;
    },
  };
}

/** What the walk needs of the tree it belongs to. */
export interface WalkSource {
  readonly runner: CommandRunner;
  /** The tenant's repository directory, the identity a run is on behalf of. */
  readonly repo: string;
  readonly env: Readonly<Record<string, string>> | undefined;
  /** The signal of the look this walk belongs to. */
  readonly signal: AbortSignal | undefined;
  /** {@link SourceTree.hasObject}, to tell why git refused. */
  holds(commit: string): Promise<boolean>;
}

/** {@link SourceTree.walk} of one tree. */
export async function* walkCommits(source: WalkSource, worktree: string, question: WalkQuestion): AsyncGenerator<WalkedCommit> {
  assertWalkQuestion(question);
  const { signal } = source;
  const inTime = (): void => {
    if (signal?.aborted === true) throw lookIsOver();
  };
  inTime();
  const { commit, limit } = question;
  const form = [...(limit === undefined ? [] : ['-n', String(limit)]), '--no-merges', '--no-renames', '--root', '--raw', '-z', '--no-abbrev', commit];
  // The whole history is read in parts, so the runner's cap on what a command prints does not apply to it.
  const spec = {
    ...historySpec('walk', form, { worktree, env: source.env, maxStdoutBytes: Number.MAX_SAFE_INTEGER }),
    maxUnreadBytes: MOST_UNREAD_BYTES,
  };
  const stream = source.runner.stream(spec, { repo: source.repo, ...(signal === undefined ? {} : { signal }) });
  try {
    const reader = createReader();
    for await (const chunk of stream.stdout) {
      for (const whole of reader.take(chunk)) {
        inTime();
        yield whole;
        inTime();
      }
    }
    const result = await stream.result;
    inTime();
    if (!result.ok) {
      if (gitRefused(result) && !(await source.holds(commit))) throw commitNotFound(commit);
      throw historyFailure(result);
    }
    const last = reader.end();
    if (last !== null) yield last;
  } finally {
    // Also when the caller leaves the loop: git is ended, and the run is over before the loop is left.
    stream.kill();
    await stream.result;
  }
}
