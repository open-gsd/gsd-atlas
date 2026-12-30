/**
 * The source files that a worktree has now and that the index does not hold. Atlas learns of a new file from the file
 * watcher; until its event comes, or when the event is lost, only a listing of the worktree knows the file. Names are
 * enough: a changed file of the index is found by its hash.
 */
import { extensionOf } from '../source-tree/index.ts';
import type { SourceTree } from '../source-tree/index.ts';

export interface NotIndexedParts {
  readonly tree: Pick<SourceTree, 'during'>;
  /** The extensions that the modules claim. */
  readonly extensions: () => readonly string[];
  /** The Indexer's cap on the size of a file. */
  readonly maxBytes: number;
  /** Those of `paths` that are the emit output of an indexed source, which the Indexer leaves out. */
  readonly outputs?: ((worktree: string, paths: readonly string[]) => Promise<ReadonlySet<string>>) | undefined;
  /** The paths that the Indexer tried and could not index. It knows of them, so they are not new. */
  readonly failed: (worktree: string) => ReadonlySet<string>;
  /** Tells the Indexer of a file as an event of the watcher would. It waits for nothing. */
  readonly hand: (worktree: string, path: string) => void;
}

/**
 * The files of `worktree` that the Indexer would index and that are not among `held`, in the order of their paths. The
 * rules are the Indexer's own: the listing of Source Tree (ignore rules, `.atlasignore`, the defaults), then its source
 * set (claimed extension, generated and vendored, binary, size; a file that can not be opened is not one).
 */
export type NotIndexed = (worktree: string, held: ReadonlyMap<string, string>, signal: AbortSignal) => Promise<readonly string[]>;

export function createNotIndexed(parts: NotIndexedParts): NotIndexed {
  return async (worktree, held, signal) => {
    // The git runs of the look end with the time of the question.
    const tree = parts.tree.during({ signal });
    const extensions = parts.extensions();
    const claimed = new Set(extensions);
    const failed = parts.failed(worktree);
    const unknown = [...(await tree.listPaths(worktree))].filter((file) => !held.has(file) && claimed.has(extensionOf(file)) && !failed.has(file));
    if (unknown.length === 0) return [];
    const outputs = (await parts.outputs?.(worktree, unknown)) ?? new Set<string>();
    // No file is hashed: the source set looks at the names, the attributes and the first bytes.
    const names = new Map(unknown.filter((file) => !outputs.has(file)).map((file) => [file, '']));
    const { files } = await tree.sourceSet(worktree, names, { extensions, maxBytes: parts.maxBytes });
    const found = [...files.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const file of found) parts.hand(worktree, file);
    return found;
  };
}
