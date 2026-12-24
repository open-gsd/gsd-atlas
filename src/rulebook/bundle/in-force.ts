/**
 * Which version of a rule, exception, lowering or checklist applies (D-35, T-05-35). Its file in the working tree applies
 * once a person approved it. Until then the approved version of the last commit does, so that an edit, a deletion or a
 * broken file neither switches a rule off nor widens an exception. A shared folder has no committed version.
 */
import { approvalOf, conceptHash } from './concepts.ts';
import type { ConceptBase } from './concepts.ts';
import { timeOf } from '../okf/frontmatter.ts';

export interface InForce<T> {
  readonly version: 'current' | 'committed' | 'none';
  /** With `none` it is the current concept, to be served as advice, when there is one that reads. */
  readonly concept?: T;
  /** A change is waiting for a person's approval while the committed version applies. */
  readonly pending: boolean;
}

export function inForce<T extends Pick<ConceptBase, 'frontmatter' | 'body'>>(versions: {
  /** `undefined` when the file is not there, `unreadable` when it does not read. */
  readonly current: T | 'unreadable' | undefined;
  readonly committed?: T | undefined;
}): InForce<T> {
  const { committed } = versions;
  const current = versions.current === 'unreadable' ? undefined : versions.current;
  const before = committed === undefined ? undefined : approvalOf(committed);
  const now = current === undefined ? undefined : approvalOf(current);

  if (current !== undefined && now?.state === 'approved') {
    // An approval written by hand records no hash, so an edit leaves it standing. Content that differs from the approved
    // commit needs an approval given after that one: the same or an earlier one did not see this content.
    const unseen =
      committed !== undefined &&
      before?.state === 'approved' &&
      timeOf(now.at) <= timeOf(before.at) &&
      conceptHash(current.frontmatter, current.body) !== conceptHash(committed.frontmatter, committed.body);
    if (!unseen) return { version: 'current', concept: current, pending: false };
  }
  if (committed !== undefined && before?.state === 'approved') return { version: 'committed', concept: committed, pending: true };
  return current === undefined ? { version: 'none', pending: false } : { version: 'none', concept: current, pending: false };
}
