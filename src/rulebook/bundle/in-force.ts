import type { ConceptBase } from './concepts.ts';

export interface InForce<T> {
  readonly version: 'current' | 'committed' | 'none';
  readonly concept?: T;
  readonly pending: boolean;
}

export function inForce<T extends Pick<ConceptBase, 'frontmatter' | 'body'>>(_versions: { readonly current: T | 'unreadable' | undefined; readonly committed?: T | undefined }): InForce<T> {
  return { version: 'none', pending: false };
}
