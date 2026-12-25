/**
 * The environment profile as every caller of the Host reads it (PROF-05; T-05-64): the worktree's concept while a person
 * confirmed it, and otherwise the one the last commit holds, which stays in force until a person confirms a change, as an
 * approved rule does. git is asked again only when HEAD moved.
 */
import { CONCEPT_MAX_BYTES, PROFILE_CONCEPT_PATH, parseConcept, readProfileStatus } from '../rulebook/index.ts';
import type { ProfileReading } from '../rulebook/index.ts';
import type { SourceTree } from '../source-tree/index.ts';
import { atHead } from './head.ts';
import type { AtHead, HeadOf } from './head.ts';
import { projectFs } from './profile.ts';

/**
 * What stands for a profile whose reading failed altogether: one may be in force, so no rule counts as decided and a
 * commit or a base does not pass as advised only.
 */
export const UNREAD_PROFILE: ProfileReading = { status: 'unconfirmed', advising_only: true, reason: 'unreadable', committed_unread: true };

export interface ProfileReader {
  /** Where the profile of `repo` stands. `committed`: the commit a check compares with, read in place of HEAD. */
  read(repo: HeadOf, committed?: string): Promise<ProfileReading>;
}

/** How many worktrees are kept in memory: one host serves several. */
const KEPT_WORKTREES = 64;

const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

/** The profile concept a commit holds, as text. Null: it holds none that can be read. */
async function conceptAt(tree: SourceTree, commit: string): Promise<string | null> {
  const { blobs } = await tree.readMany(commit, [PROFILE_CONCEPT_PATH], { maxBlobBytes: CONCEPT_MAX_BYTES });
  const bytes = blobs.get(PROFILE_CONCEPT_PATH);
  return bytes === undefined || bytes === null ? null : decoder.decode(bytes);
}

/**
 * What made the concept of the profile in force, as it says itself: `gsd-atlas/<version>` for a confirmation. The
 * committed one is in force while a change waits. Null: there is none, or it does not say.
 */
export async function confirmedBy(repo: HeadOf, reading: ProfileReading): Promise<string | null> {
  if (reading.status === 'unconfirmed') return null;
  try {
    let text: string | null;
    if (reading.pending === undefined) {
      const read = await projectFs(repo).readText(PROFILE_CONCEPT_PATH);
      text = read.kind === 'ok' ? read.text : null;
    } else text = await conceptAt(repo.tree, 'HEAD');
    const concept = text === null ? null : parseConcept(text);
    if (concept === null || 'error' in concept) return null;
    const by = (concept.frontmatter['generated'] as { readonly by?: unknown } | null | undefined)?.by;
    return typeof by === 'string' ? by : null;
  } catch {
    return null;
  }
}

export function createProfileReader(): ProfileReader {
  /** The concept of HEAD by repository and worktree. One read follows the other, so that a failure keeps the newest. */
  const kept = new Map<string, Promise<AtHead<string | null>>>();

  async function atHeadOf(repo: HeadOf): Promise<string | null> {
    const key = `${repo.identity?.storeId ?? ''}\0${repo.worktree}`;
    const next = (kept.get(key) ?? Promise.resolve(undefined)).then((before) => atHead<string | null>(repo, before, null, conceptAt));
    // The last one asked for is the last one dropped.
    kept.delete(key);
    kept.set(key, next);
    for (const [oldest] of kept) {
      if (kept.size <= KEPT_WORKTREES) break;
      kept.delete(oldest);
    }
    const { value, failed } = await next;
    // With nothing kept from before, a failure says nothing of what HEAD holds: that is not the same as no profile.
    if (failed && value === null) throw new Error('head_unread');
    return value;
  }

  return {
    read: (repo, committed) =>
      readProfileStatus({
        fs: projectFs(repo),
        root: '',
        committed: () => (committed === undefined ? atHeadOf(repo) : conceptAt(repo.tree, committed)),
      }),
  };
}
