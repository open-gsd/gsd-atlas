/**
 * The resident host's Rulebook (ADR 31 and ADR 32, both Proposed): it turns an event into file changes and has them
 * judged. It opens the SDK catalog at the first edit, reads the file as it stands through the confined Source Tree, and
 * judges with Atlas's own built-in grammars only, so a repository or an npm module can not decide a block. It starts
 * nothing and uses no network.
 */
import path from 'node:path';

import { openCatalog } from '../fact-store/index.ts';
import type { Catalog } from '../fact-store/index.ts';
import type { GrammarEngine } from '../grammar-engine/index.ts';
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

export interface HostRulebook {
  /** What the rules say about `event` under `profile`. Undefined: there was nothing that could be judged. */
  judgeEvent(repo: Resolved, event: TellEvent, profile: ProfileReading): Promise<Judged | undefined>;
  close(): Promise<void>;
}

export interface ComposeRulebookOptions {
  readonly engine: GrammarEngine;
  readonly roots: HostOptions['roots'];
  /** Where the SDK catalog is. */
  readonly catalogFile: string;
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

export function composeRulebook(options: ComposeRulebookOptions): HostRulebook {
  let opening: Promise<Catalog> | undefined;
  let analyser: UseAnalyser | undefined;
  let closed = false;

  /** The catalog, opened by the first edit. A failed open is tried again by the next one. */
  async function catalogNow(): Promise<Catalog | undefined> {
    if (closed) return undefined;
    opening ??= openCatalog({ file: options.catalogFile });
    try {
      return await opening;
    } catch {
      opening = undefined;
      return undefined;
    }
  }

  function analyserNow(): UseAnalyser {
    if (analyser !== undefined) return analyser;
    const none = path.join(options.roots.userDir, NO_REPOSITORY);
    const { modules } = resolveModules({ repoRoot: none, userDir: none, builtinDir: options.roots.builtinDir, npmRoots: [] });
    const moduleDirs = modules.filter((each) => each.source === 'builtin').map((each) => each.dir);
    analyser = createUseAnalyser({ engine: options.engine, moduleDirs });
    return analyser;
  }

  return {
    async judgeEvent(repo, event, profile) {
      const changes = await changesOf(repo, event);
      if (changes.length === 0 || closed) return undefined;
      const input = { lane: 'fast', enforcing: !profile.advising_only, changes, engines: enginesOf(profile) } as const;
      const { breaks, advice, unchecked, checked } = await judge(input, { catalog: await catalogNow(), analyser: analyserNow() });
      return { breaks: breaks.map(told), advice: advice.map(told), unchecked, checked };
    },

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
