/**
 * The answers of `findingsOf` that are kept for the next look, one for each text of a file. They live in the memory of one
 * process and hold no text of any file.
 */

/**
 * How many answers are kept. A worktree may have some thousands of uncommitted files, and every look around a command
 * asks of each one.
 */
export const KEPT_ANSWERS = 8_192;

export interface KeptAnswers<A> {
  get(key: string): A | undefined;
  set(key: string, answer: A): void;
  clear(): void;
}

export function createKeptAnswers<A>(most: number = KEPT_ANSWERS): KeptAnswers<A> {
  /** The one that was not asked for longest first. */
  const answers = new Map<string, A>();
  return {
    get(key) {
      const held = answers.get(key);
      if (held !== undefined) {
        answers.delete(key);
        answers.set(key, held);
      }
      return held;
    },
    set(key, answer) {
      answers.set(key, answer);
      for (const [oldest] of answers) {
        if (answers.size <= most) break;
        answers.delete(oldest);
      }
    },
    clear() {
      answers.clear();
    },
  };
}
