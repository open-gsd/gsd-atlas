/**
 * The judge (RULE-01, GUIDE-05; ADR 32, Proposed): file changes in; what they break, what is only advice, what could not
 * be checked and which rules were decided, out. It asks the facts it is given and parses the text it is given. It reads
 * and writes nothing, starts nothing and uses no network.
 *
 * A change breaks a rule only where it adds a use: each `(rule, key)` is counted in the file before and after, and what
 * grew can block (D-02). What was already there is advice.
 */
import { FAMILIES } from './families/index.ts';
import type { Context, Decision, Fact, FactsPort, Family } from './families/index.ts';
import { BUILTIN_FAMILIES } from './families/wording.ts';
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
  readonly facts: readonly Fact[];
  /** The command a person would run to allow this use. */
  readonly allow: string;
  /** True: the use was there before this change, so it is advice (D-02). */
  readonly already_there?: true;
  /** Where the draft of an exception for a break goes. */
  readonly draft?: string;
}

/** The file name of the exception for one rule and key. */
export const exceptionFileName = (_rule: string, _key: string): string => '';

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
  /** What is known of Node's APIs. Undefined: the catalog could not be opened. */
  readonly facts: FactsPort | undefined;
  readonly analyser: Pick<UseAnalyser, 'analyse'>;
}

const SOURCE = 'a built-in rule of gsd-atlas';
const NODE_FAMILIES = FAMILIES.filter((family) => family.platforms.includes('node'));

type Found = Exclude<Decision, 'pass'>;

/** A family's findings in one file, by key, with how many uses would block. A use that would block stands for its key. */
type InFile = Map<string, { found: Found; blocking: number }>;

function inFile(family: Family, uses: readonly ApiUse[], facts: FactsPort, context: Context): InFile {
  const byKey: InFile = new Map();
  for (const use of uses) {
    const found = family.decide(use, facts, context);
    if (found === 'pass') continue;
    const known = byKey.get(found.key) ?? { found, blocking: 0 };
    if (found.found === 'break') {
      if (known.blocking === 0) known.found = found;
      known.blocking += 1;
    }
    byKey.set(found.key, known);
  }
  return byKey;
}

/** Code unit order, which no locale changes. */
const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** `text` as one word of a shell command. */
const quoted = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`;

function findingOf(family: Family, { key, approved_way, facts }: Found, file: string): Finding {
  const title = BUILTIN_FAMILIES.find((each) => each.id === family.id)?.title ?? family.id;
  return {
    rule: { id: family.id, title, source: SOURCE },
    key,
    path: file,
    approved_way,
    facts,
    allow: `gsd-atlas rules allow ${family.id} ${quoted(key)}`,
  };
}

export async function judge(input: JudgeInput, deps: JudgeDeps): Promise<Judgement> {
  const breaks: Finding[] = [];
  const advice: Finding[] = [];
  const unchecked = new Map<string, Unchecked>();
  const skip = (family: Family, reason: UncheckedReason): void =>
    void unchecked.set(`${family.id} ${reason}`, { rule_id: family.id, reason });
  const skipAll = (families: readonly Family[], reason: UncheckedReason): void => families.forEach((family) => skip(family, reason));
  const checked = new Set<string>();
  const judgement = (): Judgement => ({
    breaks,
    advice,
    unchecked: [...unchecked.values()].sort((a, b) => order(a.rule_id, b.rule_id) || order(a.reason, b.reason)),
    checked: [...checked].sort(order),
  });

  const { facts } = deps;
  if (facts === undefined || facts.ready.length === 0) {
    skipAll(NODE_FAMILIES, facts === undefined ? 'catalog_unavailable' : 'sdk_facts_missing');
    return judgement();
  }
  const context: Context = { engines: input.engines };

  for (const change of input.changes) {
    try {
      const active = NODE_FAMILIES.filter((family) => {
        const reason = family.unchecked(facts, context);
        if (reason !== null) skip(family, reason);
        return reason === null;
      });
      const usesIn = async (content: string | null): Promise<readonly ApiUse[] | UnanalysedReason> => {
        if (content === null) return [];
        const analysis = await deps.analyser.analyse({
          path: change.path,
          content,
          isNodeModule: (specifier) => facts.isNodeModule(specifier),
          isGlobal: (name) => facts.isGlobal(name),
        });
        return 'unchecked' in analysis ? analysis.unchecked : analysis.uses;
      };
      const after = await usesIn(change.after);
      if (typeof after === 'string') {
        skipAll(active, after);
        continue;
      }
      const now = active.map((family) => ({ family, byKey: inFile(family, after, facts, context) }));
      // Only a file with such a use now can have gained one, so the text before is read only then.
      const before = now.some(({ byKey }) => byKey.size > 0) ? await usesIn(change.before) : [];
      if (typeof before === 'string') {
        skipAll(active, before);
        continue;
      }
      for (const { family, byKey } of now) {
        const stood = inFile(family, before, facts, context);
        for (const [key, { found, blocking }] of byKey) {
          const grew = blocking > (stood.get(key)?.blocking ?? 0);
          (grew && input.enforcing ? breaks : advice).push(findingOf(family, found, change.path));
        }
        checked.add(family.id);
      }
    } catch {
      // The analyser does not reject, so a throw is the facts' catalog.
      skipAll(NODE_FAMILIES, 'catalog_unavailable');
    }
  }
  return judgement();
}
