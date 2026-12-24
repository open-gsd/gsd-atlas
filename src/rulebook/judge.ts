/**
 * The judge (RULE-01, GUIDE-05; ADR 32, Proposed): file changes in; what they break, what is only advice, what could not
 * be checked and which rules were decided, out. The built-in families and the hand-written rules it is given are judged
 * alike. It asks the facts it is given and parses the text it is given. It reads and writes nothing and uses no network.
 * It starts nothing itself: a required linter rule goes to the port that the caller of the full lane gives it (D-47).
 *
 * A change breaks a rule only where it adds a use (D-02): each `(rule, key)` is counted over every file of the call, before
 * and after, so that moving a file or a use adds none. Where the count grew, the files that gained a use have a break.
 * What was there before is advice. What cannot be read is never a break.
 *
 * A global that browsers have too blocks only in a file that loads a Node module, and is advice in any other, since such
 * a file may be meant for a browser (D-54). Its uses are counted like all others, so that a module loaded later makes
 * none of them new. A hand-written rule blocks in every file. A member of `import.meta` is judged the same way, but for
 * those that no browser has (D-56).
 *
 * A member that neither Node's facts nor an installed mark knows is judged as the nearest API above it that they know. A
 * rule that a person wrote covers what is below its key already.
 */
import { createHash } from 'node:crypto';
import { isBuiltin } from 'node:module';

import { allowCommand, authoredFindings, concerns, IMPORTS, landed, shownId, takenThrough } from './authored.ts';
import type { ActiveRule, AuthoredDecision } from './authored.ts';
import { FAMILIES, SDKS } from './families/index.ts';
import type { Context, Fact, FactsPort, Family, Found } from './families/index.ts';
import type { Sdk } from './families/sdk.ts';
import { BUILTIN_FAMILIES, fill } from './families/wording.ts';
import { lintChanges, linterFindings, requiresLinter } from './linter/findings.ts';
import type { LintPort } from './linter/findings.ts';
import { applyPrecedence, emptyRuleSet, throughKey } from './precedence.ts';
import type { Precedence, RuleSet, Through } from './precedence.ts';
import { PROTECTED_RULE_ID, protectedFindings } from './protected.ts';
import type { ProtectedPlaces } from './protected.ts';
import type { ApiUse, UnanalysedReason, UseAnalyser } from './uses/analyse.ts';
import { foldKey } from './uses/key.ts';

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
  /** Where the path lands, when a link or the case of its letters makes that another one. */
  readonly reaches?: string;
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
  /** How many uses of the file the finding stands for, when they would block on their own. */
  readonly uses?: number;
  /** True: advice only because browsers have this global too and the file loads no Node module (D-54). */
  readonly shared?: true;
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

/** The findings as the exceptions and lowered rules leave them, what they did, and what was and was not decided. */
export interface Judgement extends Precedence {
  readonly unchecked: readonly Unchecked[];
  /** The ids of the rules that were decided, for at least one file. */
  readonly checked: readonly string[];
}

export interface JudgeInput {
  readonly lane: 'fast' | 'full';
  /** False: nothing blocks, and every finding is advice. */
  readonly enforcing: boolean;
  readonly changes: readonly FileChange[];
  /** The platform of the judged project. A rule written only for other platforms is not judged. */
  readonly platform: string;
  /** The project's `engines.node` range, when it has one. */
  readonly engines: string | null;
  /** What the repository and the shared folder add to the built-in rules. */
  readonly rules?: RuleSet;
  /** Today in UTC, `YYYY-MM-DD`. */
  readonly today?: string;
  /**
   * Set by the host when the changes are those of an agent's event, never from what the event says: the places that
   * `atlas/protected-files` protects. `also` are changes that only that rule looks at: of files outside the worktree, and
   * those whose result is not known.
   */
  readonly agent?: ProtectedPlaces & { readonly also?: readonly FileChange[] };
}

export interface JudgeDeps {
  /** What is known of Node's APIs. Undefined: the catalog could not be opened. */
  readonly facts: FactsPort | undefined;
  readonly analyser: Pick<UseAnalyser, 'analyse'>;
  /**
   * Runs the project's linter, which runs the project's own code (D-47). Only the check of a diff gives one, and it is
   * asked only in the full lane. Where it is not asked, every required linter rule is `full_lane_only`.
   */
  readonly lint?: LintPort;
}

const SOURCE = 'a built-in rule of gsd-atlas';
const VERIFIER = 'gsd-atlas';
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

/** The name the text of a change is read by, or undefined when neither of its names is that of code: where it lands, first. */
const codeName = (change: FileChange): string | undefined => [landed(change), change.path].find((name) => name !== undefined && isCodeFile(name));

/** Code unit order, which no locale changes. */
const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** What one rule says of one file, by key, with how many uses would block. A use that would block stands for its key. */
type InFile = AuthoredDecision['byKey'];

/** The built-in families of the platform that is judged, and the description of its SDK. */
interface Platform {
  readonly families: readonly Family[];
  readonly sdk: Sdk | undefined;
}

const platformOf = (platform: string): Platform => ({
  families: FAMILIES.filter((family) => family.platforms.includes(platform)),
  sdk: SDKS.get(platform),
});

/** Whether the SDK's facts, or a source of a family's own, say something of `key`. */
const knows = ({ families }: Platform, facts: FactsPort, key: string): boolean =>
  facts.api(key) !== null || families.some((family) => family.knows?.(facts, key) === true);

/**
 * The use as the families judge it: under its own key when that is known, else as the nearest API above it that is, with
 * that one's guard. `read` then names the expression and the API, so that it counts once however often it is taken.
 */
function judgedAs(use: ApiUse, facts: FactsPort, on: Platform): { readonly judged: ApiUse; readonly read?: string } {
  if (use.within === undefined || knows(on, facts, use.key)) return { judged: use };
  const holding = use.within.find(({ key }) => knows(on, facts, key));
  if (holding === undefined) return { judged: use };
  return { judged: { ...use, key: holding.key, guard: holding.guard }, read: `${holding.read} ${holding.key}` };
}

function inFile(family: Family, on: Platform, uses: readonly ApiUse[], path: string, facts: FactsPort, context: Context): InFile {
  const byKey: InFile = new Map();
  /** What is counted already of the expressions that read an API above a member. */
  const counted = new Set<string>();
  for (const use of uses) {
    // A load that is not awaited is for the hand-written bans alone: it takes no API of the module that a family judges.
    if (use.form === 'deferred_import') continue;
    // A name of the SDK that the file puts its own thing under is judged by the hand-written rules alone.
    if (use.assigned === true && on.sdk?.replaceable(use.key) === true) continue;
    const { judged, read } = judgedAs(use, facts, on);
    const decided = family.decide(judged, facts, context);
    if (decided === 'pass') continue;
    const repeated = read !== undefined && counted.has(read);
    for (const found of decided.also === undefined ? [decided] : [decided, decided.also]) {
      const known = byKey.get(found.key) ?? { finding: findingOf(family, found, path), blocking: 0, ...(found.shared === true ? { shared: true } : {}) };
      takenThrough(known, use);
      // A use in text that did not parse can only advise, and so can an import that only types use (D-57).
      if (found.found === 'break' && !use.in_error && use.type_only !== true && !repeated) {
        if (known.blocking === 0) known.finding = findingOf(family, found, path);
        known.blocking += 1;
        if (read !== undefined) counted.add(read);
      }
      byKey.set(found.key, known);
    }
  }
  return byKey;
}

/** The uses of one text, and why it could not be read in full. */
interface Read {
  readonly uses: readonly ApiUse[];
  readonly unread: UnanalysedReason | null;
}

const NO_TEXT: Read = { uses: [], unread: null };

/** How the analyser is told what the environment has. */
type Environment = Parameters<UseAnalyser['analyse']>[0];

/**
 * The facts' modules and globals, and without facts enough for the hand-written rules: the modules this Node has and the
 * globals the rules name.
 */
function environmentOf(facts: FactsPort | undefined, rules: readonly ActiveRule[]): Pick<Environment, 'isNodeModule' | 'isGlobal'> {
  const named = new Set(
    rules.flatMap(({ concept: { check } }) => {
      const symbol = check?.kind === 'banned_symbol' ? foldKey(check.symbol) : '';
      // The name of a global ends at the first `.` or `#`, but for `import.meta`, which holds one.
      const name = /^global#(import\.meta|[^.#]*)/.exec(symbol)?.[1];
      return name === undefined ? [] : [name];
    }),
  );
  return {
    isNodeModule: (specifier) => facts?.isNodeModule(specifier) === true || isBuiltin(specifier),
    isGlobal: (name) => facts?.isGlobal(name) === true || named.has(name),
  };
}

async function readText(
  path: string,
  content: string | null,
  environment: ReturnType<typeof environmentOf>,
  analyser: JudgeDeps['analyser'],
): Promise<Read> {
  if (content === null) return NO_TEXT;
  const analysis = await analyser.analyse({ path, content, ...environment });
  return 'unchecked' in analysis ? { uses: analysis.uses ?? [], unread: analysis.unchecked } : { uses: analysis.uses, unread: null };
}

/** A rule's findings in one file of the call. `proven`: both texts were read in full, so its uses are counted. */
interface Counted extends AuthoredDecision {
  readonly path: string;
  readonly before: InFile;
  readonly proven: boolean;
  /** The text after the change loads a module of the SDK. */
  readonly inSdk?: boolean;
}

/** Whether some use loads a module of the SDK. A type loads nothing, and a member of a global is the global's. */
const loadsSdk = (uses: readonly ApiUse[], sdk: Sdk | undefined): boolean =>
  uses.some(({ form, key }) => IMPORTS.has(form) && (sdk?.moduleOf(key) ?? null) !== null);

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
    allow: allowCommand(family.id, key),
  };
}

/** The finding as the advice it is in a file that may be meant for another platform, saying why. */
const sharedAdvice = (finding: Finding, sdk: Sdk | undefined): Finding => {
  const way = finding.approved_way.text;
  const text = sdk === undefined ? way : fill(sdk.sharedWords(finding.key), { way });
  return { ...finding, approved_way: { ...finding.approved_way, text }, shared: true };
};

const counter = (rule: string, key: string): string => `${rule}\n${key}`;

/** The findings of the whole call: what grew is a break in the files that gained it, and everything else is advice. */
function findingsOf(files: readonly Counted[], enforcing: boolean, sdk: Sdk | undefined): Pick<Judgement, 'breaks' | 'advice'> & { through: Through } {
  const was = new Map<string, number>();
  const is = new Map<string, number>();
  const add = (totals: Map<string, number>, rule: string, byKey: InFile): void => {
    for (const [key, { blocking }] of byKey) totals.set(counter(rule, key), (totals.get(counter(rule, key)) ?? 0) + blocking);
  };
  for (const { id, byKey, before, proven } of files) {
    if (!proven) continue;
    add(was, id, before);
    add(is, id, byKey);
  }

  const breaks: Finding[] = [];
  const advice: Finding[] = [];
  const through = new Map<string, string>();
  for (const { id, mayBlock, byKey, before, proven, inSdk, path } of files) {
    for (const [key, { finding, blocking, shared, through: module }] of byKey) {
      if (typeof module === 'string') through.set(throughKey(id, key, path), module);
      if (!proven || blocking === 0) {
        advice.push(finding);
        continue;
      }
      const used: Finding = { ...finding, uses: blocking };
      const grew = (is.get(counter(id, key)) ?? 0) > (was.get(counter(id, key)) ?? 0);
      if (!grew || blocking <= (before.get(key)?.blocking ?? 0)) advice.push({ ...used, already_there: true });
      else if (shared === true && inSdk !== true) advice.push(sharedAdvice(used, sdk));
      else if (!enforcing || !mayBlock) advice.push(used);
      // A draft in this repository could not open a shared rule.
      else if (used.rule.bundle !== undefined) breaks.push(used);
      else breaks.push({ ...used, draft: `${DRAFTS}/${exceptionFileName(id, key)}.md` });
    }
  }
  return { breaks, advice, through };
}

/** One attempt at a judgement, with these facts. It throws only when the facts do. */
async function judgeWith(input: JudgeInput, { analyser, lint }: JudgeDeps, facts: FactsPort | undefined): Promise<Judgement> {
  const rules = input.rules ?? emptyRuleSet();
  const unchecked = new Map<string, Unchecked>();
  const skip = (ids: readonly { readonly id: string }[], reason: UncheckedReason): void => {
    for (const { id } of ids) unchecked.set(`${id}\n${reason}`, { rule_id: id, reason });
  };
  const checked = new Set<string>();
  const guarded = input.agent === undefined ? undefined : protectedFindings([...input.changes, ...(input.agent.also ?? [])], input.agent);
  if (guarded?.concerned === true) checked.add(PROTECTED_RULE_ID);
  const lands = new Map(input.changes.flatMap((change) => [landed(change)].flatMap((to) => (to === undefined ? [] : [[change.path, to] as const]))));
  const judgement = (found: Pick<Judgement, 'breaks' | 'advice'> & { through?: Through } = { breaks: [], advice: [] }): Judgement => {
    const left = applyPrecedence(found, rules, input.today, lands, found.through);
    // Added after the exceptions and lowered rules, so that none of them opens a protected file.
    const own = guarded?.findings ?? [];
    return {
      ...left,
      breaks: input.enforcing ? [...own, ...left.breaks] : left.breaks,
      advice: input.enforcing ? left.advice : [...own, ...left.advice],
      unchecked: [...unchecked.values()].sort((a, b) => order(a.rule_id, b.rule_id) || order(a.reason, b.reason)),
      checked: [...checked].sort(order),
    };
  };

  // A deleted file and a file that is no code give no rule anything to be about.
  const changed = input.changes.filter((change) => change.after !== null && codeName(change) !== undefined);
  if (changed.length === 0) return judgement();

  // Every kind of check reads code, so a source that is missing matters to every change of a code file (D-23).
  if (rules.configIgnored === true) skip([{ id: 'shared' }], 'user_config_ignored');
  else if (rules.shared === 'unreadable') skip([{ id: 'shared' }], 'shared_rules_unreadable');
  if (rules.unreadable > 0) skip([{ id: 'repo' }], 'rule_unreadable');

  // A link or the case of a letter gives one file two names, and a rule about either is about the file.
  const concerned = rules.rules.filter((rule) =>
    changed.some((change) => concerns(rule, change.path, input.platform) || concerns(rule, landed(change) ?? change.path, input.platform)),
  );
  // The edit hook starts no linter: it is in the fast lane, and it has no port to start one with.
  const linted = concerned.filter(requiresLinter);
  const linter = input.lane === 'full' ? lint : undefined;
  if (linter === undefined) skip(linted.map((rule) => ({ id: shownId(rule) })), 'full_lane_only');
  const authored = concerned.filter((rule) => !requiresLinter(rule));

  const context: Context = { engines: input.engines };
  const on = platformOf(input.platform);
  let active: readonly Family[] = [];
  if (facts === undefined || facts.ready.length === 0) {
    skip(on.families, facts === undefined ? 'catalog_unavailable' : 'sdk_facts_missing');
  } else {
    active = on.families.filter((family) => {
      const reason = family.unchecked(facts, context);
      if (reason !== null) skip([family], reason);
      return reason === null;
    });
  }
  // Without a rule to decide, no file is parsed.
  const parsing = active.length > 0 || authored.length > 0;
  if (!parsing && (linter === undefined || linted.length === 0)) return judgement();

  // A rule with facts from two sources has a part for each, under one id. Its parts are answered as one here, so that the
  // uses before and after are counted once for the rule. The parts never find the same key.
  const builtin = (uses: readonly ApiUse[], path: string, known: FactsPort): AuthoredDecision[] => {
    const byId = new Map<string, InFile>();
    for (const family of active) byId.set(family.id, new Map([...(byId.get(family.id) ?? []), ...inFile(family, on, uses, path, known, context)]));
    return [...byId].map(([id, byKey]) => ({ id, mayBlock: true, byKey }));
  };
  const decide = (uses: readonly ApiUse[], change: FileChange): AuthoredDecision[] => [
    ...(facts === undefined ? [] : builtin(uses, change.path, facts)),
    ...authoredFindings(uses, change.path, authored, input.platform, landed(change)),
  ];

  const environment = environmentOf(facts, authored);
  const read = await Promise.all(
    (parsing ? changed : []).map(async (change) => {
      const now = await readText(codeName(change) ?? change.path, change.after, environment, analyser);
      return { change, now, found: decide(now.uses, change), inSdk: loadsSdk(now.uses, on.sdk) };
    }),
  );
  // Only a call that has such a use now can have gained one, so the texts before are read only then.
  const counting = read.some(({ found }) => found.some(({ byKey }) => byKey.size > 0));
  const stood = new Map<string, Read>();
  for (const change of counting ? input.changes : []) {
    const name = codeName(change);
    if (name !== undefined) stood.set(change.path, await readText(name, change.before, environment, analyser));
  }

  const files: Counted[] = [];
  for (const { change, now, found, inSdk } of read) {
    const { path } = change;
    const before = stood.get(path) ?? NO_TEXT;
    const unread = now.unread ?? before.unread;
    const earlier = new Map(decide(before.uses, change).map(({ id, byKey }) => [id, byKey]));
    for (const each of found) {
      if (unread === null) checked.add(each.id);
      else skip([each], unread);
      files.push({ ...each, path, before: earlier.get(each.id) ?? new Map(), proven: unread === null, inSdk });
    }
  }
  // What a deleted file held counts as there before, so that moving it adds nothing.
  for (const change of input.changes) {
    const { path, after } = change;
    const before = stood.get(path);
    if (after !== null || before === undefined || before.unread !== null) continue;
    for (const each of decide(before.uses, change)) files.push({ ...each, path, byKey: new Map(), before: each.byKey, proven: true });
  }
  // Last, so that a second attempt without facts does not run the linter twice.
  const code = input.changes.filter((change) => codeName(change) !== undefined);
  for (const answered of linter === undefined ? [] : await lintChanges(linted, code, input.platform, linter)) {
    const found = linterFindings(answered);
    files.push(...found.files);
    for (const id of found.checked) checked.add(id);
    for (const { rule_id, reason } of found.unchecked) skip([{ id: rule_id }], reason);
  }
  return judgement(findingsOf(files, input.enforcing, on.sdk));
}

export async function judge(input: JudgeInput, deps: JudgeDeps): Promise<Judgement> {
  try {
    return await judgeWith(input, deps, deps.facts);
  } catch {
    // The analyser does not reject, so a throw is the facts' catalog. The hand-written rules need none.
    return judgeWith(input, deps, undefined);
  }
}
