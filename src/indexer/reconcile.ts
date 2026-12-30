/**
 * Reconcile (IDX-03, D-13): the correctness mechanism of the Indexer. The file watcher only makes freshness quick;
 * Reconcile makes it true. It takes a snapshot of the worktree through Source Tree, keeps the source files, asks
 * the Fact Store which paths differ (`store.reconcile`) and indexes exactly those, then records the overlay. An
 * event that was never delivered, an atomic-rename save the watcher reported oddly, a branch switch, a file
 * written while nothing was watching: all of them are repaired by the next Reconcile.
 *
 * A file watch reports the same changes, a branch switch most of all. A run that knows what differs tells so
 * (`hooks.covering`) before it reads any of it, so that the queue does not index those paths a second time.
 *
 * With the hashes kept from the run before (`hooks.kept`), the snapshot reads only the files that are not stamped as
 * they were; what makes a kept hash count is Source Tree's to say.
 *
 * A full build is the same operation at the `indexing` priority (see `build.ts`); the paths the store already
 * holds cost nothing, so a Reconcile of an unchanged tree touches no file, parses nothing and moves no watermark.
 *
 * The paths to index are handed to `processBatch` in chunks, which hashes them again before it reads them. That
 * second hash is deliberate (STO-02): a hash taken during the snapshot says nothing about the file a moment later,
 * and facts must never be filed under a hash the bytes they came from do not have.
 *
 * Other jobs may commit while a Reconcile runs (a file event, an `ensureFresh`). The overlay it writes at the end
 * replaces the whole overlay, so for every path such a job touched the overlay takes the hash the store holds NOW
 * (`hooks.touched`), never the older hash of the snapshot.
 */
import { UnknownWorktree } from '../fact-store/index.ts';
import type { Writer } from '../fact-store/index.ts';
import { MAX_CITATIONS_PER_FILE, diagnostic } from '../facts/index.ts';
import type { Diagnostic } from '../facts/index.ts';
import { CITATION_COMMENT_TOO_LONG } from '../grammar-engine/index.ts';
import { SOURCE_TREE_CODES } from '../source-tree/index.ts';
import type { ExclusionCounts, KeptHashes, SourceTree } from '../source-tree/index.ts';
import { compareCodeUnits, emitOutputsAmong, processBatch, runJob, triedHash } from './process.ts';
import type { PathResult, ProcessContext } from './process.ts';
import { IndexerError } from './types.ts';
import type { FailedPath, ReconcileOutcome } from './types.ts';

/** The aggregated note a run leaves when it kept emit outputs out of the overlay; counts only, never a path. */
export const EMIT_OUTPUT_NOT_INDEXED = 'emit_output_not_indexed';

/** `indexing` for start-up, watcher problems, HEAD changes and builds; `maintenance` for the idle timer. */
export type ReconcilePriority = 'indexing' | 'maintenance';

export interface ReconcileTarget {
  /** The worktree root, also the Fact Store's worktree id. */
  readonly worktree: string;
  /** The branch or commit the overlay tracks. */
  readonly ref: string;
}

/**
 * How many paths are handed to batch processing at a time. Not a timeout, a queue bound or a gate threshold, so it
 * has no row in 02-CONSTANTS.md: it only bounds how much one Governor submission holds.
 */
const RECONCILE_CHUNK = 256;

/**
 * Tells the Indexer what a run did path by path, so it can keep its failure list and send notices: the results of
 * the paths it indexed (oversize ones included, as failures) and the paths that left the overlay.
 */
export type ReconcileObserver = (results: readonly PathResult[], departed: readonly string[]) => void;

export interface ReconcileHooks {
  readonly observe?: ReconcileObserver;
  /**
   * Paths that other jobs committed since the run began. The set may grow while the run is in progress; it is read
   * once, right before the overlay is written.
   */
  readonly touched?: ReadonlySet<string>;
  /** Told once, with the paths the run is about to index, before it reads any of them. */
  readonly covering?: (paths: readonly string[]) => void;
  /** The hashes the snapshot uses again and adds to. Without them every listed file is hashed. */
  readonly kept?: KeptHashes;
}

/** What a run found and did: the {@link ReconcileOutcome} plus what a build reports. */
export interface ReconcileReport extends ReconcileOutcome {
  /** Files in the source set: the ones the overlay now maps. */
  readonly files: number;
  /** Snapshot diagnostics plus one diagnostic per file the source set dropped (and one count of unclaimed extensions). */
  readonly skipped: readonly Diagnostic[];
  readonly failed: readonly FailedPath[];
  /**
   * How many files the snapshot left out of the index: by the built-in tooling and build-output defaults and by the
   * repository's `.atlasignore` (quick task 261021-re7). The same numbers ride `skipped` as two pathless notes.
   */
  readonly excluded: ExclusionCounts;
  /** How many files git hashed for the snapshot; the others had a kept hash. */
  readonly hashed: number;
}

/**
 * The hash a path should keep in the overlay after a run. A path that failed keeps the hash of the facts it
 * already has (so they keep serving until the next Reconcile retries it); with none, the hash git computed on
 * disk, which makes the path pending.
 */
async function overlayHash(ctx: ProcessContext, worktree: string, result: PathResult, onDisk: string): Promise<string> {
  if (result.outcome !== 'failed') return result.hash ?? onDisk;
  try {
    return (await ctx.store.hashesAt(worktree, [result.path])).get(result.path) ?? onDisk;
  } catch (error) {
    if (error instanceof UnknownWorktree) return onDisk;
    throw error;
  }
}

/** Let the overlay say what the store holds now for the paths other jobs committed during the run. */
async function applyTouched(ctx: ProcessContext, worktree: string, overlay: Map<string, string>, touched: ReadonlySet<string>): Promise<void> {
  const paths = [...touched];
  let held: ReadonlyMap<string, string>;
  try {
    held = await ctx.store.hashesAt(worktree, paths);
  } catch (error) {
    if (error instanceof UnknownWorktree) return;
    throw error;
  }
  for (const rel of paths) {
    const hash = held.get(rel);
    if (hash === undefined) overlay.delete(rel);
    else overlay.set(rel, hash);
  }
}

/** `tree` for one snapshot that uses `kept` again, and in `answered` the files that needed no hash of git. */
function lookWith(tree: SourceTree, kept: KeptHashes, answered: Set<string>): SourceTree {
  return tree.during({
    // Nothing ends a Reconcile's snapshot early.
    signal: new AbortController().signal,
    kept: {
      now: () => kept.now(),
      get size() {
        return kept.size;
      },
      of(worktree, basis) {
        const hashes = kept.of(worktree, basis);
        return {
          get(rel, stamp, attributes) {
            const hash = hashes.get(rel, stamp, attributes);
            if (hash !== undefined) answered.add(rel);
            return hash;
          },
          set: (rel, stamp, attributes, hash) => {
            hashes.set(rel, stamp, attributes, hash);
          },
          delete: (rel) => {
            hashes.delete(rel);
          },
          prune: (paths) => {
            hashes.prune(paths);
          },
        };
      },
    },
  });
}

/** Ends the run between two of its pieces once the Indexer is stopping. */
function stopIfAsked(ctx: ProcessContext): void {
  if (ctx.isStopped()) throw new IndexerError('stopped', 'the indexer was stopped');
}

/** How many files of the worktree's overlay hold a citation gap, from the store. A worktree the store does not know has none. */
async function citationGapFiles(ctx: ProcessContext, worktree: string): Promise<number> {
  try {
    return (await ctx.store.at(worktree).citationGaps()).data.files;
  } catch (error) {
    if (error instanceof UnknownWorktree) return 0;
    throw error;
  }
}

/**
 * Compare `target.worktree` with the store and index what differs, then record the overlay. Rejects only with
 * `IndexerError('stopped')` or when the Writer itself is unusable; everything about a single file is a result.
 */
export async function reconcileWorktree(
  ctx: ProcessContext,
  writer: Writer,
  target: ReconcileTarget,
  priority: ReconcilePriority,
  hooks: ReconcileHooks = {},
): Promise<ReconcileReport> {
  const { worktree, ref } = target;
  const startedAt = ctx.now();
  const job = { cls: priority } as const;
  const extensions = ctx.host.extensions();

  const answered = new Set<string>();
  const look = hooks.kept === undefined ? ctx.tree : lookWith(ctx.tree, hooks.kept, answered);
  const snapshot = await runJob(ctx, job, () => look.snapshot(worktree));
  stopIfAsked(ctx);
  // A snapshot lists only files git does not ignore, so these paths need no ignore verdict later.
  ctx.filter.learn(worktree, snapshot.files.keys());
  const source = await runJob(ctx, job, () =>
    ctx.tree.sourceSet(worktree, snapshot.files, { extensions, maxBytes: ctx.config.maxFileBytes }),
  );
  // The emit outputs of included sources get no facts (TSM-03, OQ3): they are left out of the truth, so the overlay this
  // run writes does not map them, whether or not it held them before. One question for the whole run.
  const excluded = await runJob(ctx, job, () => emitOutputsAmong(ctx, worktree, source.files.keys()));
  const truth: ReadonlyMap<string, string> =
    excluded.size === 0 ? source.files : new Map([...source.files].filter(([filePath]) => !excluded.has(filePath)));
  // A source file over the byte cap is a failure of the run (named in `failed`), not a silent skip, and it keeps
  // any facts it already has, exactly as a file the engine refuses does.
  const oversize = source.skipped
    .filter((d) => d.code === SOURCE_TREE_CODES.sourceTooLarge && d.subject !== undefined)
    .map((d) => d.subject as string);
  const isOversize = new Set(oversize);

  stopIfAsked(ctx);
  const { reindex } = await ctx.store.reconcile({ worktree, pathToHash: truth });
  const toIndex = reindex.filter((path) => truth.has(path)).sort(compareCodeUnits);
  const departed = reindex.filter((path) => !truth.has(path) && !isOversize.has(path));
  hooks.covering?.(toIndex);

  const results: PathResult[] = [];
  for (let from = 0; from < toIndex.length; from += RECONCILE_CHUNK) {
    stopIfAsked(ctx);
    results.push(...(await processBatch(ctx, writer, worktree, toIndex.slice(from, from + RECONCILE_CHUNK), { job })));
  }
  // A stopped run writes no overlay: what was committed stays, and the next Reconcile compares the tree with it again.
  stopIfAsked(ctx);

  const overlay = new Map(truth);
  for (const result of results) {
    if (result.outcome === 'removed' || result.outcome === 'skipped') {
      overlay.delete(result.path);
    } else {
      overlay.set(result.path, await overlayHash(ctx, worktree, result, truth.get(result.path) as string));
    }
  }
  for (const path of oversize) {
    const result: PathResult = { path, outcome: 'failed', code: SOURCE_TREE_CODES.sourceTooLarge };
    overlay.set(path, await overlayHash(ctx, worktree, result, snapshot.files.get(path) as string));
  }
  if (hooks.touched !== undefined && hooks.touched.size > 0) await applyTouched(ctx, worktree, overlay, hooks.touched);
  const finalOverlay = new Map([...overlay].sort(([a], [b]) => compareCodeUnits(a, b)));
  await writer.setOverlay(worktree, ref, finalOverlay);
  const tooLarge: PathResult[] = [];
  for (const path of oversize) {
    const tried = await triedHash(ctx.store, worktree, path, snapshot.files.get(path));
    tooLarge.push({ path, outcome: 'failed', code: SOURCE_TREE_CODES.sourceTooLarge, ...(tried === undefined ? {} : { tried }) });
  }
  hooks.observe?.([...results, ...tooLarge], departed);

  const failures: FailedPath[] = [
    ...results.filter((r) => r.outcome === 'failed').map((r) => ({ worktree, path: r.path, code: r.code ?? 'internal_error' })),
    ...oversize.map((path) => ({ worktree, path, code: SOURCE_TREE_CODES.sourceTooLarge })),
  ];
  // A comment over the comment size bound is skipped whole and mentions past the per-file cap are dropped, so citations are missing
  // from the files that hold such a gap: one counted note, fixed text, no path and no repository text, says so. The count is the
  // store's (the files of this overlay that hold a gap, read after the overlay is written), not what this run happened to parse.
  const gapFiles = await citationGapFiles(ctx, worktree);
  const skipped: Diagnostic[] = [
    ...snapshot.diagnostics,
    ...source.skipped.filter((d) => d.code !== SOURCE_TREE_CODES.sourceTooLarge),
    ...(excluded.size === 0
      ? []
      : [
          diagnostic(
            EMIT_OUTPUT_NOT_INDEXED,
            'info',
            `${String(excluded.size)} ${excluded.size === 1 ? 'file is' : 'files are'} the emit output of an included source and ${excluded.size === 1 ? 'is' : 'are'} not indexed`,
          ),
        ]),
    ...(gapFiles === 0
      ? []
      : [
          diagnostic(
            CITATION_COMMENT_TOO_LONG,
            'info',
            `${String(gapFiles)} ${gapFiles === 1 ? 'file has' : 'files have'} ADR mentions that are not indexed (a comment over the comment size bound, or more than ${String(MAX_CITATIONS_PER_FILE)} mentions in one file); citations from them are missing`,
          ),
        ]),
  ];
  return {
    changed: reindex.length,
    parsed: results.filter((r) => r.outcome === 'parsed').length,
    linked: results.filter((r) => r.outcome === 'linked').length + (truth.size - toIndex.length),
    removed: departed.length + results.filter((r) => r.outcome === 'removed').length,
    durationMs: Math.max(0, ctx.now() - startedAt),
    files: truth.size,
    skipped,
    failed: failures,
    excluded: snapshot.excluded,
    hashed: snapshot.files.size - answered.size,
  };
}
