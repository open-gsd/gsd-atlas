/**
 * The bundles as one question reads them, and the file of a rule's id (HIST-03). A repository's bundle is its `okf`
 * folder, in the working tree and in a commit; a shared folder is a bundle as a whole. Nothing here writes.
 */
import fs from 'node:fs';
import path from 'node:path';

import { CONCEPT_MAX_BYTES, isId } from './concepts.ts';
import { loadBundle } from './load.ts';
import type { Bundle, BundleAdapter } from './load.ts';
import { BUNDLE_MAX_ENTRIES, BUNDLE_MAX_LEVELS, createFolderReader, createTextsReader } from './reader.ts';
import type { BundleText } from './reader.ts';

/** Where the repository's bundle is. */
export const BUNDLE_ROOT = 'okf';

const RULES = `${BUNDLE_ROOT}/atlas/rules/`;
const DRAFT_RULES = `${BUNDLE_ROOT}/atlas/drafts/rules/`;

const EMPTY: Bundle = { rules: [], exceptions: [], lowerings: [], checklists: [], drafts: [], unreadable: [], ignored_keys: [], other_okf: 0 };

/** What reading the bundle of a commit needs of a Source Tree. */
export interface CommitFiles {
  listTree(commit: string): Promise<{ readonly entries: readonly { readonly path: string }[] }>;
  readMany(commit: string, paths: readonly string[], options?: { readonly maxBlobBytes?: number }): Promise<{ readonly blobs: ReadonlyMap<string, Uint8Array | null> }>;
}

const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

/** The bundle a commit holds, within the limits of the folder reader. Links and submodules are no files of a tree. */
export async function loadCommitBundle(tree: CommitFiles, commit: string, adapter: BundleAdapter = 'repository'): Promise<Bundle> {
  const root = adapter === 'repository' ? BUNDLE_ROOT : '';
  const prefix = root === '' ? '' : `${root}/`;
  const paths = (await tree.listTree(commit)).entries
    .map((entry) => entry.path)
    .filter((name) => name.startsWith(prefix) && /\.md$/i.test(name) && name.slice(prefix.length).split('/').length <= BUNDLE_MAX_LEVELS)
    .slice(0, BUNDLE_MAX_ENTRIES);
  if (paths.length === 0) return EMPTY;
  const { blobs } = await tree.readMany(commit, paths, { maxBlobBytes: CONCEPT_MAX_BYTES });
  const texts = new Map<string, string>();
  for (const [name, bytes] of blobs) if (bytes !== null) texts.set(name, decoder.decode(bytes));
  return loadBundle({ reader: createTextsReader(texts), adapter, root });
}

/** The repository's bundle as the working tree has it. A link at `okf`, or anything that is no folder, is not followed. */
export async function loadWorkingBundle(worktree: string): Promise<Bundle> {
  const dir = path.join(worktree, BUNDLE_ROOT);
  const refused: Bundle = { ...EMPTY, unreadable: [{ path: BUNDLE_ROOT, problem: 'refused' }] };
  try {
    if (!fs.lstatSync(dir).isDirectory()) return refused;
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    return code === 'ENOENT' || code === 'ENOTDIR' ? EMPTY : refused;
  }
  const folder = createFolderReader(dir);
  const prefix = `${BUNDLE_ROOT}/`;
  return loadBundle({
    reader: {
      list: async () => {
        const listing = await folder.list();
        return 'missing' in listing ? listing : { paths: listing.paths.map((name) => `${prefix}${name}`), truncated: listing.truncated };
      },
      readText: (name) => folder.readText(name.slice(prefix.length)),
    },
    adapter: 'repository',
    root: BUNDLE_ROOT,
  });
}

/**
 * The text of one concept of the repository's bundle as the working tree has it, at a path from the root of the worktree.
 * As the bundle is read: a link at `okf` or below it is not followed.
 */
export async function readWorkingConcept(worktree: string, file: string): Promise<BundleText> {
  const dir = path.join(worktree, BUNDLE_ROOT);
  try {
    if (!fs.lstatSync(dir).isDirectory()) return { kind: 'refused' };
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    return { kind: code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'refused' };
  }
  return createFolderReader(dir).readText(file.slice(BUNDLE_ROOT.length + 1));
}

/** The shared folder's bundle as it is on disk. */
export const loadSharedBundle = (dir: string): Promise<Bundle> => loadBundle({ reader: createFolderReader(dir), adapter: 'shared', root: '' });

/** A rule as a verdict names it: `repo/<id>` or `shared/<id>`; `id` is that of the concept. */
export interface NamedRule {
  readonly scope: 'repository' | 'shared';
  readonly id: string;
}

export function ruleName(shown: string): NamedRule | undefined {
  const [, scope, id] = /^(repo|shared)\/(.+)$/.exec(shown) ?? [];
  if (id === undefined || !isId(id)) return undefined;
  return { scope: scope === 'repo' ? 'repository' : 'shared', id };
}

/** The file of a rule. `draft`: only a proposal has the id, so there is no rule yet. */
export interface RuleFile {
  readonly path: string;
  readonly draft: boolean;
}

type Held = Pick<Bundle, 'rules' | 'drafts' | 'unreadable'>;

/**
 * The file of the rule `id` in these bundles, the first that knows it first. A rule comes before a draft, as the
 * Rulebook reads them, and of two files with one id it is the one the loader took. Last, a file in the place of the rule
 * that does not read. The path is always one that a bundle listed: the id is never made into a path.
 */
export function ruleFile(id: string, bundles: readonly Held[]): RuleFile | undefined {
  const found: ReadonlyArray<(bundle: Held) => RuleFile | undefined> = [
    (bundle) => {
      const rule = bundle.rules.find((each) => each.id === id);
      return rule === undefined ? undefined : { path: rule.path, draft: false };
    },
    (bundle) => {
      const draft = bundle.drafts.find((each) => each.kind === 'rule' && each.id === id);
      return draft === undefined ? undefined : { path: draft.path, draft: true };
    },
    (bundle) => {
      const broken = bundle.unreadable.find(({ path: at }) => at === `${RULES}${id}.md` || at === `${DRAFT_RULES}${id}.md` || at === `${id}.md`);
      return broken === undefined ? undefined : { path: broken.path, draft: broken.path.startsWith(DRAFT_RULES) };
    },
  ];
  for (const find of found) {
    for (const bundle of bundles) {
      const file = find(bundle);
      if (file !== undefined) return file;
    }
  }
  return undefined;
}
