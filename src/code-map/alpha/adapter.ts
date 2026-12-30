/**
 * The alpha pipeline (Source Tree, Indexer, Grammar Engine, Fact Store) as a back-end of the Code Map (ADR 34 decision
 * 4, proposed). Users are found by the walk that `code_impact` does, over the reader that the caller hands in; text is
 * searched in the files that this reader lists.
 */
import path from 'node:path';
import { symbolKey } from '../../facts/index.ts';
import type { DegradedCode, Watermark } from '../../facts/index.ts';
import { StoreClosed, UnknownWorktree } from '../../fact-store/index.ts';
import type { Reader, SymbolRecord } from '../../fact-store/index.ts';
import { DEFAULT_QUERY_CONFIG, MAX_TARGETS, findTargets, walkDependents } from '../../query/index.ts';
import type { QueryConfig } from '../../query/index.ts';
import type { SourceTree } from '../../source-tree/index.ts';
import { MapClosed, NotInRepo } from '../types.ts';
import { searchSnapshot } from './search.ts';
import type { BackEnd, Dependents, DependentsOptions, MapUse, Resolution, Target, TargetRef } from '../types.ts';

export interface AlphaDeps {
  /** The reader of one worktree. */
  readonly reader: (worktree: string) => Reader;
  /** Where the text search reads files and asks for their hashes, which also says whether a `package.json` is there. */
  readonly tree: Pick<SourceTree, 'readText' | 'hashPaths'>;
  readonly config?: QueryConfig;
}

const targetOf = (record: SymbolRecord): Target => ({
  identity: record.identity,
  name: record.identity.qualifiedName,
  kind: record.identity.kind,
  path: record.source_path,
  span: record.span,
  confidence: record.confidence,
  handle: record.debug,
});

const fileTarget = (file: string): Target => ({ identity: null, name: file, kind: 'file', path: file, confidence: 'EXTRACTED' });

/** What the Fact Store throws, in the two errors that a back-end may let out. */
async function mapped<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof UnknownWorktree) throw new NotInRepo(error.message, { cause: error });
    if (error instanceof StoreClosed) throw new MapClosed(error.message, { cause: error });
    throw error;
  }
}

/** The newer watermark, and the codes of both. */
function seen() {
  let watermark: Watermark = { seq: 0, stalePaths: [] };
  const degraded = new Set<DegradedCode>();
  return {
    add(answer: { readonly watermark: Watermark; readonly degraded?: readonly DegradedCode[] | undefined }): void {
      if (answer.watermark.seq >= watermark.seq) watermark = answer.watermark;
      for (const code of answer.degraded ?? []) degraded.add(code);
    },
    get: () => ({ watermark, degraded: [...degraded] }),
  };
}

export function createAlphaBackEnd(deps: AlphaDeps): BackEnd {
  const config = deps.config ?? DEFAULT_QUERY_CONFIG;

  /** The definition around `line` (counted from 1) of the file, the innermost one; undefined where no definition is. */
  async function definedAt(reader: Reader, file: string, line: number, reads: ReturnType<typeof seen>): Promise<SymbolRecord | undefined> {
    const facts = await reader.fileFacts(file);
    const at = line - 1;
    const inner = (facts.data?.symbols ?? [])
      .filter((symbol) => symbol.span.startLine <= at && at <= symbol.span.endLine)
      .sort((a, b) => a.span.endLine - a.span.startLine - (b.span.endLine - b.span.startLine) || b.span.startLine - a.span.startLine)[0];
    if (inner === undefined) return undefined;
    const named = await reader.find(inner.name, { mode: 'exact' });
    reads.add(named);
    return named.data.find(
      (record) => record.source_path === file && record.span.startLine === inner.span.startLine && record.span.startColumn === inner.span.startColumn,
    );
  }

  async function resolve(worktree: string, ref: TargetRef): Promise<Resolution> {
    const reader = deps.reader(worktree);
    if ('symbol' in ref) {
      const search = await findTargets(reader, { worktree, config }, { name: ref.symbol, path: ref.path }, MAX_TARGETS);
      return {
        targets: search.targets.map((target) => targetOf(target.record)),
        capped: search.capped,
        watermark: search.watermark,
        degraded: search.degraded,
      };
    }
    const file = path.posix.normalize(ref.path);
    const reads = seen();
    const facts = await reader.fileFacts(file);
    reads.add(facts);
    if (facts.data === null) return { targets: [], capped: false, ...reads.get() };
    const record = ref.line === undefined ? undefined : await definedAt(reader, file, ref.line, reads);
    return { targets: [record === undefined ? fileTarget(file) : targetOf(record)], capped: false, ...reads.get() };
  }

  async function dependents(targets: readonly Target[], options: DependentsOptions): Promise<Dependents> {
    const reader = deps.reader(options.worktree);
    const reads = seen();
    const uses = new Map<string, MapUse>();
    let capped = false;
    /** Each symbol or file once, at the smallest hop that reaches it from any target. */
    const offer = (use: MapUse): void => {
      const key = use.identity === null ? `f:${use.path}` : `s:${symbolKey(use.identity)}`;
      const known = uses.get(key);
      if (known === undefined || use.hop < known.hop) uses.set(key, use);
    };

    for (const target of targets) {
      // The time of the question is over: what was found is given, as a cut answer.
      if (options.signal?.aborted === true) {
        capped = true;
        break;
      }
      if (target.identity === null) {
        if (options.depth < 1) continue;
        const importers = await reader.importers(target.path, { depth: options.depth });
        reads.add(importers);
        const ofHop = new Map<number, number>();
        /** A file with two import statements counts once against the cap. */
        const listed = new Set<string>();
        for (const record of importers.data) {
          if (record.importer === target.path || listed.has(record.importer)) continue;
          listed.add(record.importer);
          const hop = record.hops;
          const count = (ofHop.get(hop) ?? 0) + 1;
          ofHop.set(hop, count);
          if (count > options.cap) {
            capped = true;
            continue;
          }
          offer({
            identity: null,
            name: record.importer,
            kind: 'file',
            path: record.importer,
            span: record.span,
            hop,
            via: 'import',
            tier: 'grammar',
            confidence: record.confidence,
            handle: record.debug,
          });
        }
        continue;
      }
      const found = await reader.symbol(target.identity);
      reads.add(found);
      if (found.data === null) continue;
      const walk = await walkDependents(reader, found.data, found.watermark, {
        depth: options.depth,
        cap: options.cap,
        timeoutMs: config.resolveTimeoutMs,
        hint: null,
        signal: options.signal,
      });
      reads.add(walk);
      capped ||= walk.cappedHops.length > 0;
      for (const item of walk.items) {
        offer({
          identity: item.identity,
          name: item.identity?.qualifiedName ?? item.path,
          kind: item.kind,
          path: item.path,
          span: item.span,
          hop: item.hop,
          via: item.via,
          tier: item.tier,
          confidence: item.chain,
          handle: item.handle,
        });
      }
    }
    return { uses: [...uses.values()], capped, ...reads.get() };
  }

  return {
    id: 'alpha',
    status: () => Promise.resolve({ id: 'alpha', state: 'ready' }),
    resolve: (worktree, ref) => mapped(() => resolve(worktree, ref)),
    dependents: (targets, options) => mapped(() => dependents(targets, options)),
    snapshot: (worktree) =>
      mapped(async () => {
        const listed = await deps.reader(worktree).files();
        return { watermark: listed.watermark, files: listed.data };
      }),
    searchText: (worktree, words, options) => mapped(() => searchSnapshot({ tree: deps.tree, worktree }, words, options)),
    sourceOf: (worktree, file) =>
      mapped(async () => {
        const facts = await deps.reader(worktree).fileFacts(file);
        const source = facts.data === null ? null : { path: file, imports: facts.data.imports, refSites: facts.data.refSites };
        return { source, watermark: facts.watermark, degraded: facts.degraded ?? [] };
      }),
    // The index holds source files only, so the working tree says where a `package.json` is.
    packageFolders: (worktree, folders) =>
      mapped(async () => {
        const manifests = folders.map((folder) => `${folder}/package.json`);
        const { files } = await deps.tree.hashPaths(worktree, manifests);
        return [...files.keys()].map((file) => path.posix.dirname(file));
      }),
  };
}
