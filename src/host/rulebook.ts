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
import { applyChange } from './changes.ts';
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

/** A finding in the Guide's words. The Guide counts redirects on `target`, and an escalation gives `allow`. */
const told = ({ rule, approved_way, facts, path: target, key, allow }: Finding): Judged['breaks'][number] => ({
  rule,
  approved_way,
  facts,
  target,
  key,
  allow,
});

/** What is said of a file too large to read: the one built-in rule that reads a file's text could not be checked. */
const TOO_LARGE = { rule_id: 'atlas/experimental-api', reason: 'file_too_large' } as const;

/** The project's `engines.node` range as the profile read it. */
function enginesOf(reading: ProfileReading): string | null {
  if (reading.status === 'unconfirmed') return null;
  const range = reading.profile.evidence.find((each) => each.field === 'node_floor' && each.key === 'engines.node')?.raw;
  return typeof range === 'string' ? range : null;
}

/**
 * What the event says it does to files: its `changes`, or else the whole file a `write` proposes. An `edit` without
 * changes proposes at most pieces of a file, which are no file to judge.
 */
function describedBy({ action, changes, paths, proposed_content: content }: TellEvent): NonNullable<TellEvent['changes']> {
  if (changes !== undefined) return changes;
  const [file, ...more] = paths ?? [];
  if (action !== 'write' || content === undefined || file === undefined || more.length > 0) return [];
  return [{ path: file, operation: 'write', content }];
}

/**
 * Each file the event touches, as it stands and as the event would leave it. A path outside the worktree is neither read
 * nor judged, and a change that does not fit its file is left out: the agent's own tool fails on it. `tooLarge`: a file
 * was not judged because it is too large to read.
 */
async function changesOf(repo: Resolved, event: TellEvent): Promise<{ readonly changes: readonly FileChange[]; readonly tooLarge: boolean }> {
  const fs = projectFs(repo);
  const files = new Map<string, FileChange>();
  let tooLarge = false;

  /** A path of the event, from the worktree root. Undefined: it is not in the worktree. */
  const within = (named: string): string | undefined => {
    const [file] = fromRoot(repo, event.session.worktree, [named]);
    if (file === undefined || file === '' || file === '..' || file.startsWith('../') || path.isAbsolute(file)) return undefined;
    return file;
  };

  /** The file as it stands. Undefined: it can not be read, so no change of it can be judged. */
  async function standing(file: string): Promise<FileChange | undefined> {
    const current = await fs.readText(file);
    if (current.kind === 'ok') return { path: file, before: current.text, after: current.text };
    if (current.kind === 'missing') return { path: file, before: null, after: null };
    tooLarge ||= current.kind === 'too_large';
    return undefined;
  }

  for (const change of describedBy(event)) {
    const file = within(change.path);
    const to = change.to === undefined ? undefined : within(change.to);
    if (file === undefined || (change.to !== undefined && to === undefined)) continue;
    const held = files.get(file) ?? (await standing(file));
    if (held === undefined) continue;
    const applied = applyChange(held.after, { ...change, path: file, ...(to === undefined ? {} : { to }) });
    if (!applied.ok) {
      files.delete(file);
      continue;
    }
    // What a moved file holds goes with it, so the new path is compared with the old text and a move adds no use (D-02).
    if (applied.moved_from !== undefined) files.set(file, { path: file, before: held.before, after: null });
    files.set(applied.path, { path: applied.path, before: held.before, after: applied.after });
  }
  return { changes: [...files.values()], tooLarge };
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
    const { changes, tooLarge } = await changesOf(repo, event);
    const unread = tooLarge ? [TOO_LARGE] : [];
    if (closed) return undefined;
    if (changes.length === 0) return tooLarge ? { breaks: [], advice: [], unchecked: unread, checked: [] } : undefined;
    const input = { lane: 'fast', enforcing: !profile.advising_only, changes, engines: enginesOf(profile) } as const;
    const before = faults;
    const { breaks, advice, unchecked, checked } = await judge(input, { catalog: await catalogNow(), analyser: analyserNow() });
    const known = unchecked.some((each) => each.reason === TOO_LARGE.reason);
    const judged = { breaks: breaks.map(told), advice: advice.map(told), unchecked: known ? unchecked : [...unchecked, ...unread], checked };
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
