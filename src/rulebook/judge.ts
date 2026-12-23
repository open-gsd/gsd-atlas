/**
 * The judge (RULE-01, GUIDE-05; ADR 32, Proposed): file changes in; what they break, what is only advice, what could not
 * be checked and which rules were decided, out. It reads the catalog and parses the text it is given. It writes nothing,
 * starts nothing and uses no network.
 *
 * A change breaks a rule only where it adds a use: each `(rule, key)` is counted in the file before and after, and what
 * grew can block (D-02). What was already there is advice.
 */
import { isBuiltin } from 'node:module';

import type { Catalog, SdkRecord, SdkSymbolRow } from '../fact-store/index.ts';
import type { ApiUse, UnanalysedReason, UseAnalyser } from './uses/analyse.ts';

export const RULE_IDS = [
  'atlas/api-availability',
  'atlas/experimental-api',
  'atlas/deprecated-api',
  'atlas/required-reason-api',
  'atlas/protected-files',
  'atlas/unreviewed-approval',
] as const;
export type RuleId = (typeof RULE_IDS)[number];

/** One file's change. `path` is from the worktree root, with `/`; null text is a file that does not exist. */
export interface FileChange {
  readonly path: string;
  readonly before: string | null;
  readonly after: string | null;
}

export interface Finding {
  readonly rule: { readonly id: string; readonly title: string; readonly source: string };
  readonly key: string;
  readonly path: string;
  readonly approved_way: { readonly text: string; readonly example?: string };
  readonly facts: readonly {
    readonly statement: string;
    readonly citation: { readonly source: string; readonly read_at_version?: string; readonly verified_by?: string };
  }[];
  /** The command a person would run to allow this use. */
  readonly allow: string;
}

export type UncheckedReason =
  | UnanalysedReason
  | 'sdk_facts_missing'
  | 'typescript_facts_missing'
  | 'engines_range_missing'
  | 'catalog_unavailable'
  | 'full_lane_only'
  | 'linter_disabled'
  | 'linter_not_installed'
  | 'linter_config_error'
  | 'linter_config_not_committed'
  | 'linter_timeout'
  | 'linter_parse_error'
  | 'shared_rules_unreadable'
  | 'user_config_ignored'
  | 'rule_unreadable';

export interface Unchecked {
  readonly rule_id: string;
  readonly reason: UncheckedReason;
}

export interface Judgement {
  readonly breaks: readonly Finding[];
  readonly advice: readonly Finding[];
  readonly unchecked: readonly Unchecked[];
  /** The ids of the rules that were decided, for at least one file. */
  readonly checked: readonly string[];
}

export interface JudgeInput {
  readonly lane: 'fast' | 'full';
  /** False: nothing blocks, and every finding is advice. */
  readonly enforcing: boolean;
  readonly changes: readonly FileChange[];
  /** The project's `engines.node` range, when it has one. */
  readonly engines: string | null;
}

export interface JudgeDeps {
  /** Undefined: the catalog could not be opened. */
  readonly catalog: Pick<Catalog, 'sdks' | 'symbol' | 'modules'> | undefined;
  readonly analyser: Pick<UseAnalyser, 'analyse'>;
}

const EXPERIMENTAL = { id: 'atlas/experimental-api', title: 'No experimental Node API', source: 'a built-in rule of gsd-atlas' } as const;
/** D-01: the approved way when the data names no replacement. */
const ANY_WAY = 'Use a stable API, or ask a person to allow this one by name.';

interface Facts {
  readonly sdk: SdkRecord;
  isNodeModule(specifier: string): boolean;
  symbol(key: string): SdkSymbolRow | undefined;
}

/** The newest Node the catalog holds, or why there is none to judge with. */
function nodeFacts(catalog: JudgeDeps['catalog']): Facts | 'catalog_unavailable' | 'sdk_facts_missing' {
  if (catalog === undefined) return 'catalog_unavailable';
  try {
    const sdk = [...catalog.sdks('node')].sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }))[0];
    if (sdk === undefined) return 'sdk_facts_missing';
    const modules = new Set(catalog.modules('node'));
    return {
      sdk,
      // Without `node:`, a name is Node's only if this Node resolves it to itself: `sqlite` alone is an npm package.
      isNodeModule: (specifier) =>
        specifier.startsWith('node:') ? modules.has(specifier.slice('node:'.length)) : isBuiltin(specifier) && modules.has(specifier),
      symbol: (key) => catalog.symbol(sdk.id, key),
    };
  } catch {
    return 'catalog_unavailable';
  }
}

interface Use {
  /** The key the finding and an exception name: the module's when the level is the page's. */
  readonly key: string;
  readonly api: string;
  readonly row: SdkSymbolRow;
  count: number;
}

/** The uses of experimental APIs among `uses`, by the key of their finding. */
function experimental(uses: readonly ApiUse[], facts: Facts): Map<string, Use> {
  const found = new Map<string, Use>();
  for (const { key: api } of uses) {
    const row = facts.symbol(api);
    if (row === undefined || row.stability === null || Math.floor(Number(row.stability)) !== 1) continue;
    const key = row.stabilityFrom === 'page' ? api.replace(/#.*$/s, '') : api;
    const known = found.get(key);
    if (known === undefined) found.set(key, { key, api, row, count: 1 });
    else known.count += 1;
  }
  return found;
}

function findingOf({ key, api, row }: Use, file: string, { sdk }: Facts): Finding {
  const subject = key === api ? api : `${api} comes from ${key}, which`;
  return {
    rule: EXPERIMENTAL,
    key,
    path: file,
    approved_way: { text: row.replacement === null ? ANY_WAY : `Use ${row.replacement} instead.` },
    facts: [
      {
        statement: `${subject} has stability ${String(row.stability)} (experimental) in Node ${sdk.version}.`,
        citation: { source: row.sourceUrl, read_at_version: sdk.version },
      },
    ],
    allow: `gsd-atlas rules allow ${EXPERIMENTAL.id} '${key}'`,
  };
}

export async function judge(input: JudgeInput, deps: JudgeDeps): Promise<Judgement> {
  const breaks: Finding[] = [];
  const advice: Finding[] = [];
  const unchecked = new Map<UncheckedReason, Unchecked>();
  const skip = (reason: UncheckedReason): void => void unchecked.set(reason, { rule_id: EXPERIMENTAL.id, reason });
  let decided = false;

  const facts = nodeFacts(deps.catalog);
  if (typeof facts === 'string') skip(facts);
  else {
    for (const change of input.changes) {
      try {
        const usesIn = async (content: string | null): Promise<Map<string, Use> | UnanalysedReason> => {
          if (content === null) return new Map();
          const analysis = await deps.analyser.analyse({ path: change.path, content, isNodeModule: facts.isNodeModule });
          return 'unchecked' in analysis ? analysis.unchecked : experimental(analysis.uses, facts);
        };
        const after = await usesIn(change.after);
        if (typeof after === 'string') {
          skip(after);
          continue;
        }
        // Only a file that uses such an API now can have gained one, so the text before is read only then.
        const before = after.size === 0 ? after : await usesIn(change.before);
        if (typeof before === 'string') {
          skip(before);
          continue;
        }
        for (const use of after.values()) {
          const grew = use.count > (before.get(use.key)?.count ?? 0);
          (grew && input.enforcing ? breaks : advice).push(findingOf(use, change.path, facts));
        }
        decided = true;
      } catch {
        // The analyser does not reject, so a throw is the catalog's.
        skip('catalog_unavailable');
      }
    }
  }
  return { breaks, advice, unchecked: [...unchecked.values()], checked: decided ? [EXPERIMENTAL.id] : [] };
}
