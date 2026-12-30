/**
 * The answers of `findingsOf` that are kept for the next look, one for each text of a file. They live in the memory of one
 * process and hold no text of any file.
 *
 * Their number follows the looks: every look around a command asks of each uncommitted code file, so a look that can not
 * keep one answer for each of them finds none of them the next time. There is room for the files of the last look of each
 * worktree and for the changed files of its sessions, with a quarter more for texts that were replaced, and never for
 * fewer than {@link KEPT_ANSWERS}.
 */

/** How many answers may always be kept. */
export const KEPT_ANSWERS = 8_192;
/** The looks of this many worktrees have room at once. */
const MOST_WORKTREES = 32;

/** The file an answer is about. */
export interface AnswerFile {
  readonly worktree: string;
  readonly file: string;
}

export interface KeptAnswers<A> {
  readonly size: number;
  get(key: string): A | undefined;
  set(key: string, answer: A, of: AnswerFile): void;
  /**
   * A look at `worktree` asks of `files`, and `changed` more answers are about files its sessions changed. When there is
   * no more room, the answers of files that are not among `files` go first.
   */
  expect(worktree: string, files: readonly string[], changed: number): void;
  clear(): void;
}

export function createKeptAnswers<A>(floor: number = KEPT_ANSWERS): KeptAnswers<A> {
  /** The one that was not asked for longest first. */
  const answers = new Map<string, { readonly answer: A; readonly of: AnswerFile }>();
  /** The keys of files that the last look of their worktree did not list. */
  const gone = new Set<string>();
  /** How many answers the last look of each worktree asks for, the worktree looked at longest ago first. */
  const wanted = new Map<string, number>();
  let most = floor;

  return {
    get size() {
      return answers.size;
    },
    get(key) {
      const held = answers.get(key);
      if (held === undefined) return undefined;
      gone.delete(key);
      answers.delete(key);
      answers.set(key, held);
      return held.answer;
    },
    set(key, answer, of) {
      gone.delete(key);
      answers.delete(key);
      answers.set(key, { answer, of });
      while (answers.size > most) {
        const next = gone.values().next().value ?? answers.keys().next().value;
        if (next === undefined) break;
        gone.delete(next);
        answers.delete(next);
      }
    },
    expect(worktree, files, changed) {
      wanted.delete(worktree);
      wanted.set(worktree, files.length + changed);
      for (const [oldest] of wanted) {
        if (wanted.size <= MOST_WORKTREES) break;
        wanted.delete(oldest);
      }
      const all = [...wanted.values()].reduce((sum, count) => sum + count, 0);
      most = Math.max(floor, all + Math.ceil(all / 4));
      const listed = new Set(files);
      for (const [key, { of }] of answers) {
        if (of.worktree !== worktree) continue;
        if (listed.has(of.file)) gone.delete(key);
        else gone.add(key);
      }
    },
    clear() {
      answers.clear();
      gone.clear();
      wanted.clear();
      most = floor;
    },
  };
}
