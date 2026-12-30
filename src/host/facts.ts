/**
 * When Node's data is downloaded, rechecked and left alone (SDK-01, RULE-06; D-04 and D-37 in 05-CONTEXT.md; ADR 33
 * and ADR 3, both Proposed). The build is the SDK module's; this decides who calls it.
 *
 * A build starts when a range is wanted whose lines the catalog lacks, one at a time, for every range wanted so far. A
 * process that stays rechecks at its start and then once a day, and a person refreshes on demand. A build that failed
 * waits for one of those two, so that no event repeats it. A range is waited for only until its own lines are there or
 * have failed: what a build reads after them holds nobody. With the download turned off, or with nothing to download
 * through, nothing is requested. A refresh with the download off still removes a damaged catalog and builds into a new
 * one what needs no download.
 *
 * The catalog is opened for one job at a time and closed after it. It is a cache: a refresh removes a file that is
 * damaged or no database and builds a new one. A file of a newer Atlas, a busy one and one that may not be read stay.
 *
 * The facts of a repository's installed compiler and type packages are built here too. They are read from its own files,
 * so the download switch does not apply to them.
 */
import fs from 'node:fs';

import { isCorruptionError, openCatalog } from '../fact-store/index.ts';
import type { Catalog } from '../fact-store/index.ts';
import { systemClock } from '../facts/index.ts';
import type { Clock } from '../facts/index.ts';
import { effectiveRange, linesBefore, linesFrom } from '../rulebook/index.ts';
import type { ProfileReading } from '../rulebook/index.ts';
import { NODE_PARSER_VERSION, buildNodeFacts, buildTypescriptFacts, typescriptInstall } from '../sdk/index.ts';
import type { BuildReport } from '../sdk/index.ts';
import type { Resolved } from './route.ts';

/** How often a resident host rechecks. */
export const FACTS_RECHECK_MS = 86_400_000;
/** The id that turns the download off in `providers.disabled`. */
export const NODE_DATA_PROVIDER = 'nodejs-api-data';

export type FactsState = 'ready' | 'building' | 'missing' | 'off';

/** The Node range the facts of a repository are about. Null: nothing was confirmed, or it names no Node. */
export function factsRange(reading: ProfileReading): string | null {
  if (reading.status === 'unconfirmed') return null;
  const declared = reading.profile.evidence.find((each) => each.field === 'node_floor' && each.key === 'engines.node')?.raw;
  return effectiveRange({ declared: typeof declared === 'string' ? declared : null, floor: reading.profile['deployment-targets']['node'] ?? null });
}

/** A repository whose installed compiler and type packages facts are built from. */
export interface FactsProject {
  readonly worktree: string;
  readonly reading: ProfileReading;
}

/** What a refresh did with the download turned off: it requested nothing. */
export interface FactsRefresh extends BuildReport {
  readonly off: true;
  /** A damaged catalog was removed, and what needs no download was built into a new one. */
  readonly repaired: boolean;
}

export interface FactsKeeperOptions {
  /** The SDK catalog's file. */
  readonly catalog: { readonly file: string };
  readonly clock: Clock;
  /** The user turned the download off. */
  readonly disabled: boolean;
  /** What the data is downloaded through. Absent: nothing is ever requested. */
  readonly fetch?: typeof fetch | undefined;
  /** A process that stays: from `warm` on it rechecks, at once and then once in `FACTS_RECHECK_MS`. */
  readonly background: boolean;
}

export interface FactsKeeper {
  /** The facts of `range` are wanted: what the catalog lacks of them is built. It never waits. */
  want(range: string): void;
  /**
   * A person asks: recheck now, with the lines of `range` among them, and say what each source gave. With the download
   * turned off, only a damaged catalog is dealt with, with the facts of `project` built into the new one.
   */
  refresh(range?: string, project?: FactsProject): Promise<BuildReport | FactsRefresh>;
  /** Wait for the facts of `range`, joining the build that runs or starting the missing one. A failed build is not repeated. */
  ready(range: string): Promise<'ready' | 'missing' | 'off'>;
  state(range: string): FactsState;
  /** What the last build said, when there was one. */
  lastReport(): BuildReport | undefined;
  /** The TypeScript facts of what `repo` installed are wanted. It never waits. */
  wantTypes(repo: Pick<Resolved, 'worktree'>, profile: ProfileReading): void;
  /** The SDK ids of the installed versions, or null while there are none yet. */
  typesOf(repo: Pick<Resolved, 'worktree'>): readonly string[] | null;
  /** Settles when every build of TypeScript facts wanted so far has ended. A failed one is not repeated. */
  typesReady(): Promise<void>;
  /** Read what the catalog holds and, in the background, start the recheck. One time for every caller. */
  warm(): Promise<void>;
  /** Abort a running build, which leaves whole lines, and start no other. */
  close(): Promise<void>;
}

/** What was built for one worktree: what it was read from, and the ids, null until they are there. */
interface Typed {
  readonly stamp: string;
  sdks: readonly string[] | null;
}

/** How many worktrees have their TypeScript facts kept: one host serves several. */
const KEPT_WORKTREES = 64;

/** What the catalog holds of Node. */
interface View {
  /** The newest released major the last release list named; 0 before any was read. */
  readonly newest: number;
  readonly released: ReadonlySet<number>;
  readonly held: ReadonlySet<number>;
  /** The lines of `held` that the parser of this Atlas read. */
  readonly current: ReadonlySet<number>;
}

const NOTHING_SEEN: View = { newest: 0, released: new Set(), held: new Set(), current: new Set() };
const lineOf = (version: string): number => Number(version.split('.', 1)[0]);

function viewOf(catalog: Catalog): View {
  const sdks = catalog.sdks('node');
  const held = new Set(sdks.map((sdk) => lineOf(sdk.version)));
  const current = new Set(sdks.filter((sdk) => sdk.parser === NODE_PARSER_VERSION).map((sdk) => lineOf(sdk.version)));
  const [list] = catalog.sdks('node-releases');
  if (list === undefined) return { ...NOTHING_SEEN, held, current };
  const newest = lineOf(list.version);
  const released = new Set<number>();
  for (let line = 0; line <= newest; line += 1) if (catalog.symbol(list.id, String(line)) !== undefined) released.add(line);
  return { newest, released, held, current };
}

/**
 * Every released line `range` needs, from the lowest it reaches to the newest, is in the catalog as this Atlas reads it,
 * and there is at least one. What an earlier parser read is still judged with until the build that this asks for has
 * replaced it.
 */
function covers({ newest, released, current }: View, range: string): boolean {
  const lines = linesFrom(range, newest).filter((line) => released.has(line));
  return lines.length > 0 && lines.every((line) => current.has(line));
}

const EMPTY: BuildReport = { built: [], kept: [], failed: [] };
const OFFLINE: BuildReport = { built: [], kept: [], failed: [{ source: 'https://nodejs.org', reason: 'offline' }] };
/** The report when the catalog itself can not be opened, read or written. It names no path and no error text. */
const NO_CATALOG: BuildReport = { built: [], kept: [], failed: [{ source: 'the SDK catalog', reason: 'catalog_unavailable' }] };
const ignore = (): void => {};

/** A wake-up that does not hold the process, which a timer of the system clock would. */
function wakeUp(clock: Clock, ms: number, fn: () => void): () => void {
  if (clock !== systemClock) return clock.after(ms, fn);
  const timer = setTimeout(fn, ms);
  timer.unref();
  return () => clearTimeout(timer);
}

export function createFactsKeeper(options: FactsKeeperOptions): FactsKeeper {
  const { clock, disabled, background } = options;
  const { file } = options.catalog;
  const request = options.fetch;
  const wanted = new Set<string>();
  /** Ranges a build left without their facts: the next recheck or refresh tries them again. */
  const failed = new Set<string>();
  /** Ranges a build is queued or running for. */
  const pending = new Set<string>();
  const abort = new AbortController();
  /** Ranges whose lines the running build has behind it, and who waits for one of the others to be. */
  const behind = new Set<string>();
  const waiting = new Map<string, Set<() => void>>();
  let view = NOTHING_SEEN;
  let report: BuildReport | undefined;
  /** The jobs run one after the other; this settles with the last of them. */
  let tail: Promise<unknown> = Promise.resolve();
  let draining = false;
  let warmed: Promise<void> | undefined;
  let cancelRecheck: (() => void) | undefined;
  let closed = false;
  /** The TypeScript facts of each worktree. */
  const types = new Map<string, Typed>();
  /** Their builds, one after the other and beside the jobs above: none of them waits for a download. */
  let typing: Promise<unknown> = Promise.resolve();

  const silent = (): boolean => closed || disabled || request === undefined;

  function queued<T>(job: () => Promise<T>): Promise<T> {
    const run = tail.then(job);
    tail = run.then(ignore, ignore);
    return run;
  }

  async function withCatalog<T>(work: (catalog: Catalog) => T | Promise<T>): Promise<T> {
    const catalog = await openCatalog({ file });
    try {
      return await work(catalog);
    } finally {
      catalog.close();
    }
  }

  const look = (): Promise<void> =>
    withCatalog((catalog) => {
      view = viewOf(catalog);
    });

  /**
   * Build the lines of every wanted range and recheck the lines the catalog holds. Last comes what is read below a range:
   * no verdict waits for it, so a build that is cut short leaves it out first.
   */
  async function build(catalog: Catalog): Promise<BuildReport> {
    const { held } = viewOf(catalog);
    let covered: readonly string[] | undefined;
    let newest = 0;
    const done = new Set<number>();
    report = await buildNodeFacts({
      catalog,
      clock,
      fetch: request,
      signal: abort.signal,
      beforeLine: (line, soFar) => {
        view = viewOf(catalog);
        for (const range of new Set([...(covered ?? []), ...pending])) {
          const tried = covered?.includes(range) === true && linesFrom(range, newest).every((each) => done.has(each) || !view.released.has(each));
          if (behind.has(range) || !(tried || covers(view, range))) continue;
          // What the lines so far gave, for a caller that asks why the range is missing.
          report = { built: [...soFar.built], kept: [...soFar.kept], failed: [...soFar.failed] };
          settle(range);
          behind.add(range);
          for (const resolve of waiting.get(range) ?? []) resolve();
          waiting.delete(range);
        }
        done.add(line);
      },
      linesFor: (released) => {
        newest = released;
        covered = [...wanted];
        const ascending = (lines: readonly number[]): readonly number[] => [...lines].sort((a, b) => a - b);
        const needed = ascending(covered.flatMap((range) => linesFrom(range, newest)));
        const older = covered.flatMap((range) => linesBefore(range, newest));
        return [...new Set([...needed, ...ascending([...held]), ...older])];
      },
    });
    view = viewOf(catalog);
    // Without a release list no line was asked for, and every range wanted by now has had its try.
    for (const range of covered ?? [...wanted]) settle(range);
    behind.clear();
    return report;
  }

  /** The running build can do nothing more for `range`: it has its lines, or they failed. */
  function settle(range: string): void {
    pending.delete(range);
    if (covers(view, range)) failed.delete(range);
    else failed.add(range);
  }

  /** Settles when the jobs so far have ended, or before that when the lines of `range` are behind the running build. */
  function lines(range: string): Promise<unknown> {
    if (behind.has(range)) return Promise.resolve();
    const turn = new Promise<void>((resolve) => waiting.set(range, (waiting.get(range) ?? new Set()).add(resolve)));
    return Promise.race([tail, turn]);
  }

  /** A catalog error ends every wait, and is not tried again before the next recheck or refresh. */
  function gaveUp(): BuildReport {
    for (const range of wanted) if (!covers(view, range)) failed.add(range);
    pending.clear();
    report = NO_CATALOG;
    return report;
  }

  async function drain(): Promise<void> {
    try {
      // A range wanted while a build ran, and not covered by it, gets a build of its own.
      while (pending.size > 0 && !closed) {
        await withCatalog(async (catalog) => {
          view = viewOf(catalog);
          for (const range of pending) if (covers(view, range)) pending.delete(range);
          if (pending.size > 0) await build(catalog);
        });
      }
    } catch {
      gaveUp();
    }
    draining = false;
  }

  /** One recheck. With nothing wanted and nothing held there is nothing to ask about. */
  const recheck = (): Promise<BuildReport> =>
    closed
      ? Promise.resolve(EMPTY)
      : withCatalog((catalog) => {
          view = viewOf(catalog);
          return wanted.size === 0 && view.held.size === 0 ? EMPTY : build(catalog);
        });

  function removeCatalog(): void {
    view = NOTHING_SEEN;
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(`${file}${suffix}`, { force: true });
  }

  async function refreshNow(range: string | undefined): Promise<BuildReport> {
    if (request === undefined) return OFFLINE;
    if (range !== undefined) wanted.add(range);
    try {
      return await recheck();
    } catch (error) {
      if (!isCorruptionError(error)) return gaveUp();
    }
    try {
      removeCatalog();
      return await recheck();
    } catch {
      return gaveUp();
    }
  }

  /** The TypeScript facts of what `worktree` installed. They are read from its own files: nothing is downloaded. */
  const typesFrom = (worktree: string, { lib, target }: { readonly lib: readonly string[] | null; readonly target: string | null }) =>
    withCatalog((catalog) => buildTypescriptFacts({ catalog, projectRoot: worktree, lib, target, clock }));

  /**
   * A refresh with the download turned off requests nothing. A damaged catalog is removed all the same, and the
   * TypeScript facts of `project` are built into a new one. A sound file stays, none is made where there is none, and one
   * that can not be opened for another reason is left and said to be unavailable.
   */
  async function repairNow(project: FactsProject | undefined): Promise<FactsRefresh> {
    const untouched: FactsRefresh = { off: true, repaired: false, ...EMPTY };
    const unavailable: FactsRefresh = { ...untouched, failed: NO_CATALOG.failed };
    if (!fs.existsSync(file)) return untouched;
    try {
      await look();
      return untouched;
    } catch (error) {
      if (!isCorruptionError(error)) return unavailable;
    }
    let repaired = false;
    try {
      removeCatalog();
      repaired = true;
      types.clear();
      await look();
      if (project === undefined || project.reading.status === 'unconfirmed') return { ...untouched, repaired };
      const { built, kept, failed } = await typesFrom(project.worktree, project.reading.profile['language-levels'].typescript);
      return { off: true, repaired, built, kept, failed };
    } catch {
      return { ...unavailable, repaired };
    }
  }

  /** It waits for the builds of TypeScript facts, so that none writes the file while it is removed. */
  function repair(project: FactsProject | undefined): Promise<FactsRefresh> {
    const run = typing.then(() => repairNow(project));
    typing = run.then(ignore, ignore);
    return run;
  }

  function tick(): void {
    if (closed) return;
    cancelRecheck = wakeUp(clock, FACTS_RECHECK_MS, tick);
    void queued(() => recheck().catch(gaveUp));
  }

  function want(range: string): void {
    if (silent()) return;
    wanted.add(range);
    if (covers(view, range) || failed.has(range) || pending.has(range)) return;
    pending.add(range);
    if (draining) return;
    draining = true;
    void queued(drain);
  }

  /**
   * A change of an installed version, of `lib` or of `target` drops what was built for the worktree at once, so that the
   * old version's facts are not used while the new ones are read. A build that failed waits for such a change or for a
   * refresh.
   */
  function wantTypes(repo: Pick<Resolved, 'worktree'>, reading: ProfileReading): void {
    const { worktree } = repo;
    if (closed) return;
    if (reading.status === 'unconfirmed') {
      types.delete(worktree);
      return;
    }
    const { lib, target } = reading.profile['language-levels'].typescript;
    const stamp = JSON.stringify([lib, target, typescriptInstall(worktree)]);
    if (types.get(worktree)?.stamp === stamp) return;
    if (types.size >= KEPT_WORKTREES) types.clear();
    const entry: Typed = { stamp, sdks: null };
    types.set(worktree, entry);
    typing = typing
      .then(async () => {
        if (closed || types.get(worktree) !== entry) return;
        entry.sdks = (await typesFrom(worktree, { lib, target })).sdks;
      })
      .catch(ignore);
  }

  return {
    want,

    // A refresh may have removed a damaged catalog, so the next want reads the installed versions anew.
    refresh: (range, project) => (disabled ? repair(project) : queued(() => refreshNow(range)).finally(() => types.clear())),

    async ready(range) {
      if (disabled) return 'off';
      want(range);
      // What is stored needs no wait, also where the running build has not looked since it was stored.
      if (!covers(view, range)) await look().catch(ignore);
      if (!covers(view, range)) {
        await lines(range);
        // Another process may have built them.
        if (!covers(view, range) && !closed) await look().catch(ignore);
      }
      return covers(view, range) ? 'ready' : 'missing';
    },

    state(range) {
      if (disabled) return 'off';
      if (covers(view, range)) return 'ready';
      return pending.has(range) ? 'building' : 'missing';
    },

    lastReport: () => report,

    wantTypes,

    typesOf: (repo) => types.get(repo.worktree)?.sdks ?? null,
    typesReady: () => typing.then(ignore),

    warm() {
      if (warmed === undefined) {
        // Not behind the jobs: a call that waits for this must never wait for a download.
        warmed = closed ? Promise.resolve() : look().catch(ignore);
        if (background && !silent()) tick();
      }
      return warmed;
    },

    async close() {
      closed = true;
      cancelRecheck?.();
      abort.abort();
      await Promise.all([tail, typing]);
    },
  };
}
