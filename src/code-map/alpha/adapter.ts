/**
 * The alpha pipeline (Source Tree, Indexer, Grammar Engine, Fact Store) as a back-end of the Code Map (ADR 34 decision
 * 4, proposed). Users are found by the walk that `code_impact` does, over the reader that the caller hands in; text is
 * searched in the files that this reader lists.
 */
import path from 'node:path';
import { symbolKey } from '../../facts/index.ts';
import { StoreClosed, UnknownWorktree } from '../../fact-store/index.ts';
import type { Reader } from '../../fact-store/index.ts';
import { DEFAULT_QUERY_CONFIG, MAX_TARGETS, breathe, findTargets, fromOneState, walkDependents } from '../../query/index.ts';
import type { QueryConfig } from '../../query/index.ts';
import type { SourceTree } from '../../source-tree/index.ts';
import { MapClosed, NotInRepo } from '../types.ts';
import { answerByKind } from './answer.ts';
import { definedAt, fileTarget, seen, targetOf } from './reads.ts';
import { searchSnapshot } from './search.ts';
import type { BackEnd, Dependents, DependentsOptions, MapUse, Resolution, Target, TargetRef } from '../types.ts';

export interface AlphaDeps {
  /** The reader of one worktree. */
  readonly reader: (worktree: string) => Reader;
  /** Where the text search reads files and asks for their hashes, which also says whether a `package.json` is there. */
  readonly tree: Pick<SourceTree, 'readText' | 'hashPaths'>;
  readonly config?: QueryConfig;
  /** The source files of a worktree that are not among `held`. Without it no listing of the worktree is taken. */
  readonly notIndexed?: ((worktree: string, held: ReadonlyMap<string, string>, signal: AbortSignal) => Promise<readonly string[]>) | undefined;
  /** See `SearchDeps.leftOut`. */
  readonly leftOut?: ((worktree: string) => ReadonlyMap<string, string>) | undefined;
  /** What is known of a worktree without reading it. Without it the alpha says `ready` and no more. */
  readonly state?: (worktree: string) => Promise<AlphaState>;
}

/** What the host holds in memory and in the store's counts: the alpha's state is derived from this (plan 06-35). */
export interface AlphaState {
  /** The version of Atlas. */
  readonly version: string;
  readonly tiers: readonly string[];
  /** The Fact Store holds files of the worktree. */
  readonly stored: boolean;
  /** The store's sequence number for the worktree, which an answer gives as its watermark. */
  readonly seq?: number;
  /** Files that changed, or that a change of the grammars made old, and that the store has not read again. */
  readonly unread: readonly string[];
  /** A change could have been missed: the worktree is not watched, or a first look at it still runs. */
  readonly unsure: boolean;
  readonly asOf?: 'last_request';
}

/**
 * The alpha's `status`. It is `behind` whenever the store can be behind the files: the Indexer knows of a change that the
 * store does not hold yet, or cannot know that there is none.
 */
export function createAlphaStatus(read: (worktree: string) => Promise<AlphaState>): Pick<BackEnd, 'id' | 'status'> {
  return {
    id: 'alpha',
    status: async (worktree) => {
      const { version, tiers, stored, seq, unread, unsure, asOf } = await read(worktree);
      const behind = unsure || unread.length > 0;
      const synced = !stored ? 'none' : behind ? 'behind' : 'current';
      const state = behind ? 'behind' : 'ready';
      const watermark = stored && seq !== undefined ? { watermark: seq } : {};
      return { id: 'alpha', state, version, tiers, synced, ...watermark, unread, unsure, ...(asOf === undefined ? {} : { asOf }) };
    },
  };
}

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

export function createAlphaBackEnd(deps: AlphaDeps): BackEnd {
  const config = deps.config ?? DEFAULT_QUERY_CONFIG;

  async function resolve(reader: Reader, worktree: string, ref: TargetRef): Promise<Resolution> {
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

  async function dependents(reader: Reader, targets: readonly Target[], options: DependentsOptions): Promise<Dependents> {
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
      await breathe();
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
    status: deps.state === undefined ? () => Promise.resolve({ id: 'alpha', state: 'ready' }) : createAlphaStatus(deps.state).status,
    resolve: (worktree, ref) => mapped(() => fromOneState(deps.reader(worktree), (reader) => resolve(reader, worktree, ref))),
    dependents: (targets, options) => mapped(() => fromOneState(deps.reader(options.worktree), (reader) => dependents(reader, targets, options))),
    answer: (question) =>
      mapped(() =>
        fromOneState(deps.reader(question.worktree), (reader) =>
          // What a question resolves itself is read by the same reader, so it is of the same state.
          answerByKind({ reader, config, resolve: (worktree, ref) => resolve(reader, worktree, ref) }, question),
        ),
      ),
    snapshot: (worktree) =>
      mapped(async () => {
        const listed = await deps.reader(worktree).files();
        return { watermark: listed.watermark, files: listed.data };
      }),
    searchText: (worktree, words, options) =>
      mapped(() => searchSnapshot({ tree: deps.tree, worktree, leftOut: deps.leftOut?.(worktree) }, words, options)),
    sourceOf: (worktree, file) =>
      mapped(async () => {
        const facts = await deps.reader(worktree).fileFacts(file);
        const source = facts.data === null ? null : { path: file, imports: facts.data.imports, refSites: facts.data.refSites, exports: facts.data.exports };
        return { source, watermark: facts.watermark, degraded: facts.degraded ?? [] };
      }),
    computedImports: (worktree) => mapped(async () => (await deps.reader(worktree).computedImports?.())?.data),
    ...(deps.notIndexed === undefined
      ? {}
      : { notIndexed: (worktree, snapshot, signal) => deps.notIndexed!(worktree, snapshot.files, signal) }),
    // The index holds source files only, so the working tree says where a `package.json` is.
    packageFolders: (worktree, folders) =>
      mapped(async () => {
        const manifests = folders.map((folder) => `${folder}/package.json`);
        const { files } = await deps.tree.hashPaths(worktree, manifests);
        return [...files.keys()].map((file) => path.posix.dirname(file));
      }),
  };
}
