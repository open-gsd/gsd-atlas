/**
 * A whole rule bundle from a repository's OKF folder or from a shared folder (D-24, D-35; RULE-15). Every `.md` file is
 * a concept: it loads, is counted as another tool's, or is named with its problem. Where a concept was loaded from
 * decides its scope and derivation class; nothing in the file does (RULE-04). Nothing here writes.
 */
import { parseConcept } from '../okf/frontmatter.ts';
import { CONCEPT_TYPES, readChecklistConcept, readExceptionConcept, readLoweringConcept, readRuleConcept } from './concepts.ts';
import type { ConceptBase, ConceptProblem, ExceptionConcept, LoweringConcept, RuleConcept } from './concepts.ts';
import type { BundleReader } from './reader.ts';

export type BundleAdapter = 'repository' | 'shared';

export interface LoadedFrom {
  /** The path the reader gave. */
  readonly path: string;
  readonly scope: BundleAdapter;
  readonly class: 'authored';
  /** The whole file as read. */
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

/**
 * `folder_missing` and `folder_incomplete` are about the whole bundle: its folder is their path. `source_not_allowed` is
 * a repository file that registers a source of exact facts.
 */
export type BundleProblem = ConceptProblem | 'refused' | 'duplicate_id' | 'folder_missing' | 'folder_incomplete' | 'source_not_allowed';

export interface UnreadableFile {
  readonly path: string;
  readonly problem: BundleProblem;
  /** A key Atlas owns. Never text from the file. */
  readonly field?: string;
}

/** Concepts are sorted by id, the other lists by path; all of them by code unit. */
export interface Bundle {
  readonly rules: readonly LoadedRule[];
  readonly exceptions: readonly LoadedException[];
  readonly lowerings: readonly LoadedLowering[];
  readonly checklists: readonly LoadedChecklist[];
  /** Proposals an agent handed in. They allow and enforce nothing. */
  readonly drafts: readonly LoadedDraft[];
  readonly unreadable: readonly UnreadableFile[];
  readonly ignored_keys: readonly { readonly path: string; readonly key: string }[];
  /** Concepts of a type Atlas does not use. */
  readonly other_okf: number;
}

type Kind = 'rule' | 'exception' | 'lowering' | 'checklist';

const KINDS = {
  rule: { type: CONCEPT_TYPES.rule, read: readRuleConcept },
  exception: { type: CONCEPT_TYPES.exception, read: readExceptionConcept },
  lowering: { type: CONCEPT_TYPES.lowering, read: readLoweringConcept },
  checklist: { type: CONCEPT_TYPES.checklist, read: readChecklistConcept },
} as const;

/** The folders of `<root>/atlas`, and of its `drafts`, that say what their files are. */
const FOLDERS: ReadonlyMap<string, Kind> = new Map([
  ['rules', 'rule'],
  ['exceptions', 'exception'],
  ['lowered', 'lowering'],
  ['checklists', 'checklist'],
]);

/** The type of a concept that names a source of exact facts. A repository may not add one (T-05-55). */
const SOURCE_TYPE = 'SDK Source';

function registersSource(text: string): boolean {
  const concept = parseConcept(text);
  return !('error' in concept) && concept.frontmatter['type'] === SOURCE_TYPE;
}

/** Names OKF keeps for itself. */
const RESERVED = new Set(['index.md', 'log.md']);

interface Placed {
  readonly path: string;
  /** What the folder says the file is. Without it the file's `type` says. */
  readonly kind: Kind | undefined;
  readonly draft: boolean;
  /** Below the folder that gave the kind, or below the root, with the extension. */
  readonly name: string;
}

/** Where a file of the bundle is. Only the repository's bundle has folders with a meaning. */
function placed(path: string, below: string, adapter: BundleAdapter): Placed {
  const names = below.split('/');
  if (adapter !== 'repository' || names.length < 3 || names[0] !== 'atlas') return { path, kind: undefined, draft: false, name: below };
  if (names[1] !== 'drafts') {
    const kind = FOLDERS.get(names[1] as string);
    return { path, kind, draft: false, name: kind === undefined ? below : names.slice(2).join('/') };
  }
  const kind = names.length > 3 ? FOLDERS.get(names[2] as string) : undefined;
  return { path, kind, draft: true, name: names.slice(kind === undefined ? 2 : 3).join('/') };
}

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export async function loadBundle(input: { readonly reader: BundleReader; readonly adapter: BundleAdapter; /** The bundle's folder among the reader's paths; `''` for all of them. */ readonly root: string }): Promise<Bundle> {
  const { reader, adapter, root } = input;
  const rules: LoadedRule[] = [];
  const exceptions: LoadedException[] = [];
  const lowerings: LoadedLowering[] = [];
  const checklists: LoadedChecklist[] = [];
  const drafts: LoadedDraft[] = [];
  const unreadable: UnreadableFile[] = [];
  const ignored_keys: { path: string; key: string }[] = [];
  let other_okf = 0;
  const bundle = (): Bundle => ({ rules, exceptions, lowerings, checklists, drafts, unreadable, ignored_keys, other_okf });

  const listing = await reader.list();
  const folder = root === '' ? '.' : root;
  if ('missing' in listing) {
    // A repository need not have rules. A shared folder was named by the person.
    if (adapter === 'shared') unreadable.push({ path: folder, problem: 'folder_missing' });
    return bundle();
  }
  if (listing.truncated) unreadable.push({ path: folder, problem: 'folder_incomplete' });

  const prefix = root === '' ? '' : `${root}/`;
  const files: Placed[] = [];
  for (const path of new Set(listing.paths)) {
    if (!path.startsWith(prefix)) continue;
    const below = path.slice(prefix.length);
    const names = below.split('/');
    const file = names.at(-1) as string;
    if (names.some((name) => name.startsWith('.')) || !/\.md$/i.test(file) || RESERVED.has(file)) continue;
    files.push(placed(path, below, adapter));
  }
  // Files in the Atlas folders come first, so that a file elsewhere cannot take the id of one of them.
  files.sort((a, b) => Number(a.kind === undefined) - Number(b.kind === undefined) || byCodeUnit(a.path, b.path));

  const taken = new Set<string>();
  for (const { path, kind: byFolder, draft, name } of files) {
    const read = await reader.readText(path);
    if (read.kind !== 'ok') {
      // A missing one was removed since the listing.
      if (read.kind === 'refused') unreadable.push({ path, problem: 'refused' });
      continue;
    }
    if (adapter === 'repository' && registersSource(read.text)) {
      unreadable.push({ path, problem: 'source_not_allowed' });
      continue;
    }
    let kind = byFolder;
    if (kind === undefined) {
      const concept = parseConcept(read.text);
      if ('error' in concept) {
        unreadable.push({ path, problem: concept.error });
        continue;
      }
      const type = concept.frontmatter['type'];
      kind = (Object.keys(KINDS) as Kind[]).find((each) => KINDS[each].type === type);
      if (typeof type !== 'string' || type === '') {
        unreadable.push({ path, problem: 'missing_field', field: 'type' });
        continue;
      }
      if (kind === undefined && !draft) {
        other_okf += 1;
        continue;
      }
    }
    // A business does not lower a built-in rule for others by file.
    if (kind === undefined || (adapter === 'shared' && kind === 'lowering')) {
      unreadable.push({ path, problem: 'wrong_type' });
      continue;
    }
    // Only a lower-case `.md` leaves a valid id.
    const id = name.replace(/\.md$/, '');
    const result = KINDS[kind].read(id, read.text);
    if (!result.ok) {
      unreadable.push({ path, problem: result.problem, ...(result.field === undefined ? {} : { field: result.field }) });
      continue;
    }
    // Drafts are told apart by their paths.
    if (!draft) {
      const key = `${kind} ${id}`;
      if (taken.has(key)) {
        unreadable.push({ path, problem: 'duplicate_id', field: 'id' });
        continue;
      }
      taken.add(key);
    }
    const loaded: LoadedFrom = { path, scope: adapter, class: 'authored', text: read.text };
    for (const ignored of result.value.ignored_keys) ignored_keys.push({ path, key: ignored });
    // Each reader's value goes to the list of its kind.
    const concept = { ...result.value, ...loaded };
    if (draft) drafts.push({ ...concept, kind } as LoadedDraft);
    else if (kind === 'rule') rules.push(concept as LoadedRule);
    else if (kind === 'exception') exceptions.push(concept as LoadedException);
    else if (kind === 'lowering') lowerings.push(concept as LoadedLowering);
    else checklists.push(concept);
  }

  for (const list of [rules, exceptions, lowerings, checklists]) list.sort((a, b) => byCodeUnit(a.id, b.id));
  drafts.sort((a, b) => byCodeUnit(a.path, b.path));
  unreadable.sort((a, b) => byCodeUnit(a.path, b.path));
  ignored_keys.sort((a, b) => byCodeUnit(a.path, b.path) || byCodeUnit(a.key, b.key));
  return bundle();
}
