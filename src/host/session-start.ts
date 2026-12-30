/**
 * Where each session began (HIST-02): the commit and the changed files of its worktree, noted in the session ledger at
 * the first event or question of the session.
 *
 * A note has to hold the state from before anything that the session writes. The session's start and an event before a
 * command wait for it; a note that is not done by then keeps the commit alone, because the files it reads may be written
 * already. An edit hook starts no process (ADR 32 decision 8, proposed), so a session first heard of there keeps the commit
 * alone too. Nothing here fails a request. No path and no hash goes anywhere but the ledger.
 */
import { differences, headOf, workingFiles } from '../code-map/index.ts';
import type { Clock } from '../facts/index.ts';
import type { Ledger } from '../guide/index.ts';
import type { KeptHashes, SourceTree } from '../source-tree/index.ts';

/** How long an event that lets the agent write waits for the note. */
export const NOTE_WAIT_MS = 1_500;
/** How long one note may take. */
const NOTE_DEADLINE_MS = 30_000;
/** How many sessions that could not be noted are remembered, so that no later state is noted as their start. */
const FAILED_KEPT = 1_000;

export interface NotedRepository {
  readonly worktree: string;
  readonly tree: SourceTree;
}

export interface SessionStarts {
  /**
   * Notes the start of the session once `after` settles, if nothing noted it before. It waits for nothing. With
   * `written`, the session may have changed files already, so only the commit is kept.
   */
  note(ledger: Ledger, repo: NotedRepository, sessionId: string, after: Promise<unknown>, written?: boolean): void;
  /** Notes the start now and returns when it is noted, or after the wait. */
  beforeWrite(ledger: Ledger, repo: NotedRepository, sessionId: string): Promise<void>;
  /**
   * An edit that is about to run. It waits for a note that is under way and begins none before the edit is let through,
   * as an edit hook starts no process: a session first heard of here has its commit noted after `after`, and no files.
   */
  beforeEdit(ledger: Ledger, repo: NotedRepository, sessionId: string, after: Promise<unknown>): Promise<void>;
  /** Returns when a note of the session that is under way is done. It begins none. */
  ready(repo: NotedRepository, sessionId: string): Promise<void>;
  /** Returns when no note is under way. */
  settled(): Promise<void>;
}

export interface SessionStartsOptions {
  readonly clock: Clock;
  /** The hashes of earlier looks, so that a file that did not change is not read again. */
  readonly hashes: KeptHashes;
  readonly waitMs?: number | undefined;
}

interface Pending {
  /** Set when a write was let through before the note was there. */
  late: boolean;
  /** Starts the note now. */
  go(): void;
  done: Promise<void>;
}

const keyOf = (repo: NotedRepository, sessionId: string): string => JSON.stringify([repo.worktree, sessionId]);

export function createSessionStarts({ clock, hashes, waitMs = NOTE_WAIT_MS }: SessionStartsOptions): SessionStarts {
  const under = new Map<string, Pending>();
  const failed = new Set<string>();

  function giveUp(key: string): void {
    failed.add(key);
    if (failed.size > FAILED_KEPT) failed.delete(failed.keys().next().value as string);
  }

  async function look(ledger: Ledger, repo: NotedRepository, sessionId: string, key: string, pending: Pending): Promise<void> {
    const over = new AbortController();
    const started = clock.now();
    const cancel = clock.after(NOTE_DEADLINE_MS, () => over.abort());
    try {
      const tree = repo.tree.during({ signal: over.signal, kept: hashes, timeLeft: () => NOTE_DEADLINE_MS - (clock.now() - started) });
      // The commit first: it is known even where the files can not be read.
      const commit = await headOf(tree, repo.worktree);
      const files = await workingFiles(tree, repo.worktree, commit).then(
        (now) => (now.unread.size > 0 ? null : differences(now.committed, now.files)),
        () => null,
      );
      ledger.noteSessionStart(repo.worktree, sessionId, { commit, files: pending.late ? null : files });
    } catch {
      giveUp(key);
    } finally {
      cancel();
      over.abort();
    }
  }

  /** The note of the session that is under way or begins here; undefined where there is nothing to note. */
  function begin(ledger: Ledger, repo: NotedRepository, sessionId: string, after: Promise<unknown>, late = false): Pending | undefined {
    const key = keyOf(repo, sessionId);
    const known = under.get(key);
    if (known !== undefined) return known;
    try {
      if (failed.has(key) || ledger.sessionStart(repo.worktree, sessionId) !== undefined) return undefined;
    } catch {
      return undefined;
    }
    let go = (): void => undefined;
    const hurried = new Promise<void>((resolve) => {
      go = resolve;
    });
    const pending: Pending = { late, go, done: Promise.resolve() };
    under.set(key, pending);
    pending.done = Promise.race([after, hurried])
      .catch(() => undefined)
      .then(() => look(ledger, repo, sessionId, key, pending))
      .finally(() => under.delete(key));
    return pending;
  }

  /** Waits for a note that may still be exact; one that is not done in the wait no longer is. */
  async function awaited(pending: Pending | undefined): Promise<void> {
    if (pending === undefined || pending.late) return;
    pending.go();
    let cancel = (): void => undefined;
    const waited = new Promise<'waited'>((resolve) => {
      cancel = clock.after(waitMs, () => resolve('waited'));
    });
    if ((await Promise.race([pending.done, waited])) === 'waited') pending.late = true;
    cancel();
  }

  return {
    note(ledger, repo, sessionId, after, written) {
      begin(ledger, repo, sessionId, after, written);
    },
    beforeWrite: (ledger, repo, sessionId) => awaited(begin(ledger, repo, sessionId, Promise.resolve())),
    async beforeEdit(ledger, repo, sessionId, after) {
      const pending = under.get(keyOf(repo, sessionId));
      if (pending === undefined) begin(ledger, repo, sessionId, after, true);
      else await awaited(pending);
    },
    async ready(repo, sessionId) {
      const pending = under.get(keyOf(repo, sessionId));
      pending?.go();
      await pending?.done;
    },
    async settled() {
      for (const pending of under.values()) pending.go();
      await Promise.all([...under.values()].map((pending) => pending.done));
    },
  };
}
