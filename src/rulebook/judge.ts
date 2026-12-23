/**
 * The judge (RULE-01, GUIDE-05; ADR 32, Proposed): file changes in; what they break, what is only advice, what could not
 * be checked and which rules were decided, out. It asks the facts it is given and parses the text it is given. It reads
 * and writes nothing, starts nothing and uses no network.
 *
 * A change breaks a rule only where it adds a use (D-02): each `(rule, key)` is counted over every file of the call, before
 * and after, so that moving a file or a use adds none. Where the count grew, the files that gained a use have a break.
 * What was there before is advice. What cannot be read is never a break.
 */
import { createHash } from 'node:crypto';

import { FAMILIES } from './families/index.ts';
import type { Context, Decision, Fact, FactsPort, Family } from './families/index.ts';
import { BUILTIN_FAMILIES } from './families/wording.ts';
import type { RuleSet } from './precedence.ts';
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
  readonly rule: {
    readonly id: string;
    readonly title: string;
    readonly source: string;
    readonly status: 'draft' | 'stable' | 'deprecated';
    readonly enforced_as: 'exact_fact' | 'authored';
    readonly applies_to: string[];
    /** Absent for a hand-written rule that no person's approval stands for. */
    readonly verified_by?: string;
    /** The shared bundle a shared rule came from. */
    readonly bundle?: string;
  };
  readonly key: string;
  readonly path: string;
  readonly approved_way: { readonly text: string; readonly example?: string };
  readonly facts: readonly Fact[];
  /** The command a person would run to allow this use. Absent for a shared rule: no command here allows it. */
  readonly allow?: string;
  /** True: the use was there before this change, so it is advice (D-02). */
  readonly already_there?: true;
  /** Where the draft of an exception for a break goes. */
  readonly draft?: string;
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
  /** What the repository and the shared folder add to the built-in rules. */
  readonly rules?: RuleSet;
  /** Today in UTC, `YYYY-MM-DD`. */
  readonly today?: string;
}

export interface JudgeDeps {
  /** What is known of Node's APIs. Undefined: the catalog could not be opened. */
  readonly facts: FactsPort | undefined;
  readonly analyser: Pick<UseAnalyser, 'analyse'>;
}

const SOURCE = 'a built-in rule of gsd-atlas';
const VERIFIER = 'gsd-atlas';
const NODE_FAMILIES = FAMILIES.filter((family) => family.platforms.includes('node'));
/** The files a rule about code is about. The analyser says which of these it cannot read. */
const CODE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
/** Where the drafts of exceptions are written. */
const DRAFTS = 'okf/atlas/drafts/exceptions';
const NAME_MAX = 120;

/** Whether a rule about code is about the file at `path`. */
export const isCodeFile = (path: string): boolean => CODE_FILE.test(path);

/**
 * The file name of the exception for one rule and key: lower-case letters, digits, dot and dash, at most 120 characters.
 * Where characters were changed or cut, a short hash of both keeps two of them apart.
 */
export function exceptionFileName(rule: string, key: string): string {
  const raw = `${rule}-${key}`;
  const plain = raw.toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^[-.]+|-+$/g, '');
  if (plain === raw && plain.length <= NAME_MAX) return plain;
  const hash = createHash('sha256').update(raw).digest('hex').slice(0, 8);
  return `${plain.slice(0, NAME_MAX - hash.length - 1)}-${hash}`;
}

/** Code unit order, which no locale changes. */
const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const findingOrder = (a: Finding, b: Finding): number => order(a.path, b.path) || order(a.rule.id, b.rule.id) || order(a.key, b.key);

/** `text` as one word of a shell command. */
const quoted = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`;

type Found = Exclude<Decision, 'pass'>;

/** What one family says of one file, by key, with how many uses would block. A use that would block stands for its key. */
type InFile = Map<string, { found: Found; blocking: number }>;

function inFile(family: Family, uses: readonly ApiUse[], facts: FactsPort, context: Context): InFile {
  const byKey: InFile = new Map();
  for (const use of uses) {
    const found = family.decide(use, facts, context);
    if (found === 'pass') continue;
    const known = byKey.get(found.key) ?? { found, blocking: 0 };
    // A use in text that did not parse can only advise.
    if (found.found === 'break' && !use.in_error) {
      if (known.blocking === 0) known.found = found;
      known.blocking += 1;
    }
    byKey.set(found.key, known);
  }
  return byKey;
}

/** The uses of one text, and why it could not be read in full. */
interface Read {
  readonly uses: readonly ApiUse[];
  readonly unread: UnanalysedReason | null;
}

const NO_TEXT: Read = { uses: [], unread: null };

async function readText(path: string, content: string | null, facts: FactsPort, analyser: JudgeDeps['analyser']): Promise<Read> {
  if (content === null) return NO_TEXT;
  const analysis = await analyser.analyse({
    path,
    content,
    isNodeModule: (specifier) => facts.isNodeModule(specifier),
    isGlobal: (name) => facts.isGlobal(name),
  });
  return 'unchecked' in analysis ? { uses: analysis.uses ?? [], unread: analysis.unchecked } : { uses: analysis.uses, unread: null };
}

/** A family's findings in one file of the call. `proven`: both texts were read in full, so its uses are counted. */
interface Counted {
  readonly family: Family;
  readonly path: string;
  readonly after: InFile;
  readonly before: InFile;
  readonly proven: boolean;
}

function findingOf(family: Family, { key, approved_way, facts }: Found, path: string): Finding {
  const title = BUILTIN_FAMILIES.find((each) => each.id === family.id)?.title ?? family.id;
  return {
    rule: {
      id: family.id,
      title,
      source: SOURCE,
      status: 'stable',
      enforced_as: 'exact_fact',
      applies_to: [...family.platforms],
      verified_by: VERIFIER,
    },
    key,
    path,
    approved_way,
    facts,
    allow: `gsd-atlas rules allow ${family.id} ${quoted(key)}`,
  };
}

const counter = (family: Family, key: string): string => `${family.id}\n${key}`;

/** The findings of the whole call: what grew is a break in the files that gained it, and everything else is advice. */
function findingsOf(files: readonly Counted[], enforcing: boolean): Pick<Judgement, 'breaks' | 'advice'> {
  const was = new Map<string, number>();
  const is = new Map<string, number>();
  const add = (totals: Map<string, number>, family: Family, byKey: InFile): void => {
    for (const [key, { blocking }] of byKey) totals.set(counter(family, key), (totals.get(counter(family, key)) ?? 0) + blocking);
  };
  for (const { family, after, before, proven } of files) {
    if (!proven) continue;
    add(was, family, before);
    add(is, family, after);
  }

  const breaks: Finding[] = [];
  const advice: Finding[] = [];
  for (const { family, path, after, before, proven } of files) {
    for (const [key, { found, blocking }] of after) {
      const finding = findingOf(family, found, path);
      if (!proven || blocking === 0) {
        advice.push(finding);
        continue;
      }
      const grew = (is.get(counter(family, key)) ?? 0) > (was.get(counter(family, key)) ?? 0);
      if (!grew || blocking <= (before.get(key)?.blocking ?? 0)) advice.push({ ...finding, already_there: true });
      else if (!enforcing) advice.push(finding);
      else breaks.push({ ...finding, draft: `${DRAFTS}/${exceptionFileName(family.id, key)}.md` });
    }
  }
  return { breaks: breaks.sort(findingOrder), advice: advice.sort(findingOrder) };
}

export async function judge(input: JudgeInput, deps: JudgeDeps): Promise<Judgement> {
  const unchecked = new Map<string, Unchecked>();
  const skip = (families: readonly Family[], reason: UncheckedReason): void => {
    for (const { id } of families) unchecked.set(`${id}\n${reason}`, { rule_id: id, reason });
  };
  const checked = new Set<string>();
  const judgement = (found: Pick<Judgement, 'breaks' | 'advice'> = { breaks: [], advice: [] }): Judgement => ({
    ...found,
    unchecked: [...unchecked.values()].sort((a, b) => order(a.rule_id, b.rule_id) || order(a.reason, b.reason)),
    checked: [...checked].sort(order),
  });

  // A deleted file and a file that is no code give no rule anything to be about.
  const changed = input.changes.filter((change) => change.after !== null && isCodeFile(change.path));
  if (changed.length === 0) return judgement();

  try {
    const { facts } = deps;
    if (facts === undefined || facts.ready.length === 0) {
      skip(NODE_FAMILIES, facts === undefined ? 'catalog_unavailable' : 'sdk_facts_missing');
      return judgement();
    }
    const context: Context = { engines: input.engines };
    const active = NODE_FAMILIES.filter((family) => {
      const reason = family.unchecked(facts, context);
      if (reason !== null) skip([family], reason);
      return reason === null;
    });

    const read = await Promise.all(
      changed.map(async ({ path, after }) => {
        const now = await readText(path, after, facts, deps.analyser);
        return { path, now, found: active.map((family) => ({ family, byKey: inFile(family, now.uses, facts, context) })) };
      }),
    );
    // Only a call that has such a use now can have gained one, so the texts before are read only then.
    const counting = read.some(({ found }) => found.some(({ byKey }) => byKey.size > 0));
    const stood = new Map<string, Read>();
    for (const { path, before } of counting ? input.changes : []) {
      if (isCodeFile(path)) stood.set(path, await readText(path, before, facts, deps.analyser));
    }

    const files: Counted[] = [];
    for (const { path, now, found } of read) {
      const before = stood.get(path) ?? NO_TEXT;
      const unread = now.unread ?? before.unread;
      if (unread !== null) skip(active, unread);
      for (const { family, byKey } of found) {
        if (unread === null) checked.add(family.id);
        files.push({ family, path, after: byKey, before: inFile(family, before.uses, facts, context), proven: unread === null });
      }
    }
    // What a deleted file held counts as there before, so that moving it adds nothing.
    for (const { path, after } of input.changes) {
      const before = stood.get(path);
      if (after !== null || before === undefined || before.unread !== null) continue;
      for (const family of active) {
        files.push({ family, path, after: new Map(), before: inFile(family, before.uses, facts, context), proven: true });
      }
    }
    return judgement(findingsOf(files, input.enforcing));
  } catch {
    // The analyser does not reject, so a throw is the facts' catalog.
    checked.clear();
    skip(NODE_FAMILIES, 'catalog_unavailable');
    return judgement();
  }
}
