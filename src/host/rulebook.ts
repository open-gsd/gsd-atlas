/**
 * The resident host's Rulebook (ADR 31 and ADR 32, both Proposed): it turns an event into file changes and has them
 * judged. It opens the SDK catalog at the first edit, reads the file as it stands through the confined Source Tree, and
 * judges with Atlas's own built-in grammars only, so a repository or an npm module can not decide a block. It starts
 * nothing and uses no network.
 *
 * What it can not prove never blocks: missing facts, a catalog that can not be opened and content that does not parse are
 * rules left unchecked, with the reason. Calls for one event share one judgement while it runs, since the Guide reads its
 * ledger before and after it waits and two calls at the same time would otherwise both judge.
 */
import path from 'node:path';

import { openCatalog } from '../fact-store/index.ts';
import type { Catalog } from '../fact-store/index.ts';
import { systemClock } from '../facts/index.ts';
import type { Clock } from '../facts/index.ts';
import type { GrammarEngine } from '../grammar-engine/index.ts';
import { eventKey } from '../guide/index.ts';
import type { GuideDeps, TellEvent } from '../guide/index.ts';
import { resolveModules } from '../lang/index.ts';
import { createUseAnalyser, judge } from '../rulebook/index.ts';
import type { FileChange, Finding, ProfileReading, UseAnalyser } from '../rulebook/index.ts';
import { fromRoot } from './guide.ts';
import { projectFs } from './profile.ts';
import type { Resolved } from './route.ts';
import type { HostOptions } from './types.ts';

/** The answer of the Guide's judge port. */
type Judged = NonNullable<Awaited<ReturnType<NonNullable<GuideDeps['judge']>>>>;

/** `failed`: the grammar engine threw during the judgement, so letting the action through says nothing about it. */
export type HostJudged = Judged & { readonly failed?: true };

/** How long a call waits for another's judgement of the same event, and the longest a running one is shared. */
export const SHARED_JUDGEMENT_MS = 1000;

export interface HostRulebook {
  /**
   * What the rules say about `event` under `profile`. Undefined: there was nothing that could be judged. A call for an
   * event that is being judged gets that judgement, or judges for itself once it has run for `SHARED_JUDGEMENT_MS`.
   */
  judgeEvent(repo: Resolved, event: TellEvent, profile: ProfileReading): Promise<HostJudged | undefined>;
  close(): Promise<void>;
}

export interface ComposeRulebookOptions {
  readonly engine: GrammarEngine;
  readonly roots: HostOptions['roots'];
  /** Where the SDK catalog is. */
  readonly catalogFile: string;
  /** Ends the sharing of a judgement. Default: the system clock. */
  readonly clock?: Pick<Clock, 'after'>;
}

/** A folder name inside the user's directory that is never a repository, so the module scan reads the built-ins alone. */
const NO_REPOSITORY = '.diagnostics-no-repository';

const told = ({ rule, approved_way, facts }: Finding): Judged['breaks'][number] => ({ rule, approved_way, facts });

/** The project's `engines.node` range as the profile read it. */
function enginesOf(reading: ProfileReading): string | null {
  if (reading.status === 'unconfirmed') return null;
  const range = reading.profile.evidence.find((each) => each.field === 'node_floor' && each.key === 'engines.node')?.raw;
  return typeof range === 'string' ? range : null;
}

/**
 * The change a `write` makes: the file as it stands against the content proposed. An `edit` proposes only the new pieces
 * of a file, which are no file to judge. A path outside the worktree is neither read nor judged.
 */
async function changesOf(repo: Resolved, event: TellEvent): Promise<readonly FileChange[]> {
  const content = event.proposed_content;
  if (event.action !== 'write' || content === undefined || event.paths === undefined || event.paths.length !== 1) return [];
  const [file] = fromRoot(repo, event.session.worktree, event.paths);
  if (file === undefined || file === '' || file === '..' || file.startsWith('../') || path.isAbsolute(file)) return [];
  const current = await projectFs(repo).readText(file);
  if (current.kind === 'ok') return [{ path: file, before: current.text, after: content }];
  return current.kind === 'missing' ? [{ path: file, before: null, after: content }] : [];
}

const GIVEN_UP = Symbol('given up');

interface Running {
  readonly judged: Promise<HostJudged | undefined>;
  /** Settles when the judgement has run too long to wait for. */
  readonly givenUp: Promise<typeof GIVEN_UP>;
}

/** One running judgement per key. It is forgotten when it ends, well or not, and after `SHARED_JUDGEMENT_MS` at the latest. */
function shareRunning(clock: Pick<Clock, 'after'>) {
  const running = new Map<string, Running>();

  function start(key: string, work: () => Promise<HostJudged | undefined>): Promise<HostJudged | undefined> {
    const judged = work();
    let giveUp!: () => void;
    const givenUp = new Promise<typeof GIVEN_UP>((resolve) => {
      giveUp = () => resolve(GIVEN_UP);
    });
    const entry: Running = { judged, givenUp };
    const forget = (): void => {
      if (running.get(key) === entry) running.delete(key);
    };
    const cancel = clock.after(SHARED_JUDGEMENT_MS, () => {
      forget();
      giveUp();
    });
    running.set(key, entry);
    const ended = (): void => {
      cancel();
      forget();
    };
    void judged.then(ended, ended);
    return judged;
  }

  return async (key: string, work: () => Promise<HostJudged | undefined>): Promise<HostJudged | undefined> => {
    const known = running.get(key);
    if (known === undefined) return start(key, work);
    const outcome = await Promise.race([known.judged, known.givenUp]);
    return outcome === GIVEN_UP ? start(key, work) : outcome;
  };
}

export function composeRulebook(options: ComposeRulebookOptions): HostRulebook {
  const shared = shareRunning(options.clock ?? systemClock);
  /** How often the grammar engine threw. */
  let faults = 0;
  let opening: Promise<Catalog> | undefined;
  let analyser: UseAnalyser | undefined;
  let closed = false;

  /** The catalog, opened by the first edit. A failed open is tried again by the next one. */
  async function catalogNow(): Promise<Catalog | undefined> {
    if (closed) return undefined;
    const wanted = (opening ??= openCatalog({ file: options.catalogFile }));
    try {
      return await wanted;
    } catch {
      // A later call may have started an open of its own meanwhile, which stays.
      if (opening === wanted) opening = undefined;
      return undefined;
    }
  }

  async function counted<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      faults += 1;
      throw error;
    }
  }

  /** The engine, counting what it throws: the analyser answers `parse_failed` for that too, which the text did not cause. */
  const engine: GrammarEngine = {
    async load(input) {
      const grammar = await counted(() => options.engine.load(input));
      return {
        name: grammar.name,
        abi: grammar.abi,
        run: (source) => counted(() => grammar.run(source)),
        dispose: () => grammar.dispose(),
      };
    },
    dispose: () => options.engine.dispose(),
  };

  function analyserNow(): UseAnalyser {
    if (analyser !== undefined) return analyser;
    const none = path.join(options.roots.userDir, NO_REPOSITORY);
    const { modules } = resolveModules({ repoRoot: none, userDir: none, builtinDir: options.roots.builtinDir, npmRoots: [] });
    const moduleDirs = modules.filter((each) => each.source === 'builtin').map((each) => each.dir);
    analyser = createUseAnalyser({ engine, moduleDirs });
    return analyser;
  }

  async function judgeOnce(repo: Resolved, event: TellEvent, profile: ProfileReading): Promise<HostJudged | undefined> {
    const changes = await changesOf(repo, event);
    if (changes.length === 0 || closed) return undefined;
    const input = { lane: 'fast', enforcing: !profile.advising_only, changes, engines: enginesOf(profile) } as const;
    const before = faults;
    const { breaks, advice, unchecked, checked } = await judge(input, { catalog: await catalogNow(), analyser: analyserNow() });
    const judged = { breaks: breaks.map(told), advice: advice.map(told), unchecked, checked };
    return faults === before ? judged : { ...judged, failed: true };
  }

  return {
    judgeEvent: (repo, event, profile) =>
      shared(JSON.stringify(eventKey(event, repo.worktree)), () => judgeOnce(repo, event, profile)),

    async close() {
      closed = true;
      const catalog = await opening?.catch(() => undefined);
      opening = undefined;
      catalog?.close();
      await analyser?.dispose();
      analyser = undefined;
    },
  };
}
