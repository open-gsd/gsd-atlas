/**
 * The files Atlas itself wrote because a person asked at the command line (a rule approved through `rules_apply`, a
 * confirmed profile), so that the diff check holds none of them against a session (plan 05-29). A file counts only while it
 * still holds the text that was written. It is kept in this process alone, so nothing in a repository can claim one.
 */
import { createHash } from 'node:crypto';

/** How many files are remembered: the oldest is dropped first. */
const KEPT = 1000;
const written = new Map<string, string>();

const at = (worktree: string, file: string): string => JSON.stringify([worktree, file]);
const hashOf = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

export function notePersonWrite(worktree: string, file: string, text: string): void {
  written.delete(at(worktree, file));
  written.set(at(worktree, file), hashOf(text));
  for (const [oldest] of written) {
    if (written.size <= KEPT) break;
    written.delete(oldest);
  }
}

export function writtenForPerson(worktree: string, file: string, text: string): boolean {
  return written.get(at(worktree, file)) === hashOf(text);
}
