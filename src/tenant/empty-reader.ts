/**
 * What is read of a worktree while its first index runs (D-02): the store holds nothing of it until the first file is
 * committed, so a read that finds no overlay answers with nothing instead of saying that the worktree was never built.
 */
import { UnknownWorktree } from '../fact-store/index.ts';
import type { Reader } from '../fact-store/index.ts';
import type { Answer, ComputedLoad } from '../facts/index.ts';

async function or<T>(read: () => Promise<Answer<T>>, nothing: T): Promise<Answer<T>> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof UnknownWorktree) return { data: nothing, watermark: { seq: 0, stalePaths: [] } };
    throw error;
  }
}

/** `reader`, except that a worktree without an overlay reads as empty. Every other failure stays one. */
export function emptyUntilStored(reader: Reader): Reader {
  const computed = reader.computedImports?.bind(reader);
  return {
    ...(computed === undefined ? {} : { computedImports: () => or(computed, new Map<string, readonly ComputedLoad[]>()) }),
    find: (name, options) => or(() => reader.find(name, options), []),
    refs: (id, options) => or(() => reader.refs(id, options), []),
    callers: (id, options) => or(() => reader.callers(id, options), []),
    relations: (id, options) => or(() => reader.relations(id, options), []),
    symbol: (id) => or(() => reader.symbol(id), null),
    provenance: (handle) => or(() => reader.provenance(handle), null),
    citations: (query, options) => or(() => reader.citations(query, options), []),
    citationGaps: (options) => or(() => reader.citationGaps(options), { files: 0 }),
    fileFacts: (path) => or(() => reader.fileFacts(path), null),
    files: () => or(() => reader.files(), new Map<string, string>()),
    importers: (path, options) => or(() => reader.importers(path, options), []),
    emittedAs: (path) => or(() => reader.emittedAs(path), []),
  };
}
