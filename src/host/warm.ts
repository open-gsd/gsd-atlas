/**
 * What a resident host loads at its start, so that the first hook call finds it loaded (plan 05-21; D-37 in
 * 05-CONTEXT.md): the judging grammars, beside what the facts keeper reads of the catalog.
 *
 * The Rulebook's analyser loads a grammar when a file first needs it. The start loads the same grammars through an engine
 * that keeps one load for each, so the analyser gets the load the start made or is making. An edit that arrives before
 * the start has ended waits `WARM_WAIT_MS` for it and then goes ahead with the rules unchecked, never blocked.
 */
import path from 'node:path';

import type { Clock } from '../facts/index.ts';
import type { GrammarEngine, GrammarRunResult, LoadedGrammar } from '../grammar-engine/index.ts';
import { readManifest, resolveModules } from '../lang/index.ts';
import type { Roots } from '../lang/index.ts';
import { createUseAnalyser } from '../rulebook/index.ts';
import type { HostRulebook } from './rulebook.ts';

/** How long an edit waits for the load of the start before it goes ahead unchecked. */
export const WARM_WAIT_MS = 1_000;

/** A folder name inside the user's directory that is never a repository, so the module scan reads the built-ins alone. */
const NO_REPOSITORY = '.diagnostics-no-repository';

/** One load for each grammar and its queries, whoever asks. A failed load is forgotten; the engine's dispose frees all. */
export function shareLoads(engine: GrammarEngine): GrammarEngine {
  const loads = new Map<string, Promise<LoadedGrammar>>();
  return {
    load(input) {
      const key = JSON.stringify([input.name, input.expectedSha256, input.queries]);
      let loading = loads.get(key);
      if (loading === undefined) {
        loading = engine.load(input).then((grammar) => ({
          name: grammar.name,
          abi: grammar.abi,
          run: (source: string) => grammar.run(source),
          // Another holder of this load may still run it.
          dispose: () => Promise.resolve(),
        }));
        loads.set(key, loading);
        loading.catch(() => loads.delete(key));
      }
      return loading;
    },
    dispose: () => engine.dispose(),
  };
}

const NOTHING_PARSED: GrammarRunResult = { hadBom: false, captures: [], errorBytes: 0, totalBytes: 0, missingNodes: 0 };

/** Load the grammars of Atlas's own modules, with the queries the Rulebook reads a file by. Nothing is parsed. */
export async function loadJudgingGrammars(engine: GrammarEngine, roots: Roots): Promise<void> {
  const none = path.join(roots.userDir, NO_REPOSITORY);
  const { modules } = resolveModules({ repoRoot: none, userDir: none, builtinDir: roots.builtinDir, npmRoots: [] });
  const moduleDirs = modules.filter((each) => each.source === 'builtin').map((each) => each.dir);
  // The analyser is what knows the queries: it is asked about an empty file of each module, with the parse left out.
  const analyser = createUseAnalyser({
    engine: {
      load: async (input) => ({ ...(await engine.load(input)), run: () => Promise.resolve(NOTHING_PARSED) }),
      dispose: () => Promise.resolve(),
    },
    moduleDirs,
  });
  await Promise.all(
    moduleDirs.map(async (dir) => {
      const read = readManifest(dir);
      const extension = read.ok ? read.manifest.extensions[0] : undefined;
      if (extension !== undefined) await analyser.analyse({ path: `start${extension}`, content: '', isNodeModule: () => false });
    }),
  );
}

/** Whether `done` settles within `ms`. */
function within(clock: Pick<Clock, 'after'>, ms: number, done: Promise<void>): Promise<boolean> {
  return new Promise((resolve) => {
    const cancel = clock.after(ms, () => resolve(false));
    void done.then(() => {
      cancel();
      resolve(true);
    });
  });
}

/** `rulebook`, behind a bounded wait for `warm`, which never rejects and is started by the first caller. */
export function boundedByStart(
  rulebook: Pick<HostRulebook, 'judgeEvent' | 'judgeUnread' | 'findingsOf' | 'keepAnswersFor'>,
  warm: () => Promise<void>,
  clock: Pick<Clock, 'after'>,
): Pick<HostRulebook, 'judgeEvent' | 'findingsOf' | 'keepAnswersFor'> {
  let loaded = false;
  const ready = async (): Promise<boolean> => (loaded ||= await within(clock, WARM_WAIT_MS, warm()));
  return {
    keepAnswersFor: (repo, files, changed) => rulebook.keepAnswersFor(repo, files, changed),
    judgeEvent: async (repo, event, profile) => ((await ready()) ? rulebook.judgeEvent(repo, event, profile) : rulebook.judgeUnread(repo, event, profile)),
    // Asked without the text, the rules only name themselves, which needs no grammar.
    findingsOf: async (repo, file, content, profile, look) => {
      if (await ready()) return rulebook.findingsOf(repo, file, content, profile, look);
      const { unchecked } = await rulebook.findingsOf(repo, file, null, profile);
      return { findings: null, unchecked: unchecked.map(({ rule_id }) => ({ rule_id, reason: 'sdk_facts_missing' as const })) };
    },
  };
}
