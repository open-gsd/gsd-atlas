import type { ConceptBase, ConceptProblem, ExceptionConcept, LoweringConcept, RuleConcept } from './concepts.ts';
import type { BundleReader } from './reader.ts';

export type BundleAdapter = 'repository' | 'shared';

export interface LoadedFrom {
  readonly path: string;
  readonly scope: BundleAdapter;
  readonly class: 'authored';
  readonly text: string;
}

export type LoadedRule = RuleConcept & LoadedFrom;
export type LoadedException = ExceptionConcept & LoadedFrom;
export type LoadedLowering = LoweringConcept & LoadedFrom;
export type LoadedChecklist = ConceptBase & LoadedFrom;
export type LoadedDraft =
  | (LoadedRule & { readonly kind: 'rule' })
  | (LoadedException & { readonly kind: 'exception' })
  | (LoadedLowering & { readonly kind: 'lowering' })
  | (LoadedChecklist & { readonly kind: 'checklist' });

export type BundleProblem = ConceptProblem | 'refused' | 'duplicate_id' | 'folder_missing' | 'folder_incomplete';

export interface UnreadableFile {
  readonly path: string;
  readonly problem: BundleProblem;
  readonly field?: string;
}

export interface Bundle {
  readonly rules: readonly LoadedRule[];
  readonly exceptions: readonly LoadedException[];
  readonly lowerings: readonly LoadedLowering[];
  readonly checklists: readonly LoadedChecklist[];
  readonly drafts: readonly LoadedDraft[];
  readonly unreadable: readonly UnreadableFile[];
  readonly ignored_keys: readonly { readonly path: string; readonly key: string }[];
  readonly other_okf: number;
}

export async function loadBundle(_input: { readonly reader: BundleReader; readonly adapter: BundleAdapter; readonly root: string }): Promise<Bundle> {
  return { rules: [], exceptions: [], lowerings: [], checklists: [], drafts: [], unreadable: [], ignored_keys: [], other_okf: 0 };
}
