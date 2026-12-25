/**
 * What the built-in families decide about the APIs of an SDK, written once (D-60; RULE-01, PROF-06; ADR 32 decisions 4, 5
 * and 7, Proposed). Each decision is a pure function of one use and the facts. What differs between SDKs comes from the
 * facts and from the SDK's description (`sdk.ts`):
 *
 * - available in the whole target, unless a proven guard keeps the older versions away (D-07, D-03); a use that the code
 *   may protect in a way Atlas cannot follow, or whose file compares the version with a number high enough for it, is
 *   advice (D-59, D-61);
 * - not experimental, at any sub-level (D-01), but a whole import that takes stable members alone passes (D-58), and what
 *   a newer line than the target's calls stable is advice (D-62);
 * - not deprecated when a replacement is named; without one, and for a legacy API, it is advice (D-05).
 *
 * A replacement is named as the approved way only when an agent may be sent there: it passes the same three tests
 * (PROF-06), and a built-in of the language, which has no level, is in every version of the target (D-53). An API that is
 * gone is never named, and is missing where the target has no version with it (D-55). A finding about a name that another
 * platform has too says so, and the judge decides by the file (D-54).
 *
 * What is not known is never a finding, but for one level: a name that no document has an entry for, in a module that is
 * experimental on the target, has the module's level (D-57). In a typed file such a name may be a type, so an import of it
 * blocks only where the file shows a value, and is advice otherwise.
 */
import type { ApiUse } from '../uses/analyse.ts';
import type { ApiFacts, Context, Decision, Fact, FactsPort, Family, Found, LaterLine } from './index.ts';
import type { Marks, Sdk } from './sdk.ts';
import { fill, policyWords } from './wording.ts';

/** Whether there are lines to hold, and the facts hold every one of them. */
export const allHeld = (lines: readonly number[], { ready }: FactsPort): boolean => lines.length > 0 && lines.every((line) => ready.includes(line));

/** Whether the facts hold every line the target needs. Without one of them, nothing can be said to be missing. */
export const linesReady = (facts: FactsPort): boolean => allHeld(facts.needed, facts);

/** Whether the facts hold every line of the target itself, which is what says whether the whole target has an API. */
const reachedReady = (facts: FactsPort): boolean => allHeld(facts.reached ?? facts.needed, facts);

/** The nearest member that holds the member of `key` and that the facts know, or null. */
function knownAbove(sdk: Sdk, key: string, facts: FactsPort): ApiFacts | null {
  for (const holder of sdk.holdersOf(key)) {
    const api = facts.api(holder);
    if (api !== null) return api;
  }
  return null;
}

/**
 * Whether no document of the target's own lines describes the member of `key` while its module is experimental there, so
 * that the module's level is the member's. With a line of the target missing, that line might describe it. A name that the
 * facts do not know at all (`api` is null) is described by none, unless they know what holds it, whose answer is its own.
 */
function experimentalByModule(sdk: Sdk, key: string, api: ApiFacts | null, facts: FactsPort): boolean {
  const said = api ?? knownAbove(sdk, key, facts);
  if ((said !== null && said.undescribed !== true) || !reachedReady(facts)) return false;
  const module = sdk.moduleOf(key) ?? key;
  const holder = module === key ? null : facts.api(module);
  return holder !== null && sdk.levelOf(holder) === 'experimental';
}

/** Whether every version of the target has the built-in of `key`; false for a key that is none. */
function builtinEverywhere(sdk: Sdk, key: string, facts: FactsPort, context: Context): boolean {
  const since = facts.builtinSince?.(key) ?? null;
  const target = sdk.targetOf(context);
  // Without a target there is no version that could lack it.
  return since !== null && (target === null || sdk.over({ added: [since], removed: [] }, target).state === 'present');
}

/**
 * Whether an agent may be sent to `key`: it is known, no level speaks against it, and it is not missing where the target
 * reaches. It asks no family, so two APIs that name each other do not go round.
 */
export function usable(sdk: Sdk, key: string, facts: FactsPort, context: Context): boolean {
  const api = facts.api(key);
  if (api === null) return builtinEverywhere(sdk, key, facts, context);
  // No agent is sent to an API that is gone, whichever versions the target allows.
  if (api.gone === true) return false;
  const level = sdk.levelOf(api);
  if (level !== null && level !== 'stable') return false;
  // Nor to one that the newest line calls experimental, whatever the target's own lines say.
  const newest = api.later?.[0];
  if (newest !== undefined && sdk.levelOf(newest) === 'experimental') return false;
  if (experimentalByModule(sdk, key, api, facts)) return false;
  const target = sdk.targetOf(context);
  // Without a target there is no version that could lack it.
  return target === null || (reachedReady(facts) && sdk.over(api, target).state !== 'absent');
}

/**
 * Whether an agent may be sent to a replacement that the mark of a declaration names, under the keys that it may be listed
 * by: by the three tests where the facts hold one of them, and else when nothing marks it.
 */
export function usableMarked(sdk: Sdk, spellings: readonly string[], facts: FactsPort, context: Context): boolean {
  const documented = spellings.find((each) => facts.api(each) !== null);
  if (documented !== undefined) return usable(sdk, documented, facts, context);
  return spellings.every((each) => (facts.types?.deprecated(each) ?? null) === null);
}

/**
 * Where the target lacks `api`, for a caller that tells of it without judging a use: the versions that lack it, and whether
 * every version has it. Null where the project says no target or a line is not held, so that nothing can be said.
 */
export function inTarget(
  sdk: Sdk,
  api: Pick<ApiFacts, 'added' | 'removed'>,
  facts: FactsPort,
  context: Context,
): { readonly lacking: readonly string[]; readonly whole: boolean } | null {
  const target = sdk.targetOf(context);
  if (target === null || !linesReady(facts)) return null;
  const found = sdk.over(api, target);
  return { lacking: found.state === 'absent' ? found.lacking : [], whole: found.state === 'present' };
}

const replacementOf = (sdk: Sdk, api: ApiFacts, facts: FactsPort, context: Context): string | null =>
  api.replacement !== null && usable(sdk, api.replacement, facts, context) ? api.replacement : null;

/** A sentence about an API, with the document it was read from. */
function cited(statement: string, { source, version, read_at }: Pick<ApiFacts, 'source' | 'version' | 'read_at'>): Fact {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(read_at)?.[0];
  return { statement, citation: { source, url: source, read_at_version: version, ...(day === undefined ? {} : { read_at: day }) } };
}

const sharedMark = (shared: boolean): { readonly shared?: true } => (shared ? { shared: true } : {});

/** What a finding about a level names: the module when the level is its page's, so that one exception covers it. */
function levelled(sdk: Sdk, key: string, api: ApiFacts): { readonly key: string; readonly subject: string } {
  const named = api.stability_from === 'page' ? (sdk.moduleOf(key) ?? key) : key;
  return { key: named, subject: named === key ? key : fill(policyWords(sdk.nouns).comesFrom, { api: key, module: named }) };
}

/**
 * Whether some version of `target` lacks the whole module of `key`, so that no test for a member helps. Of a name of no
 * module, and of a module that no fact knows, nothing is said.
 */
function moduleLacked(sdk: Sdk, key: string, facts: FactsPort, target: string): boolean {
  const name = sdk.moduleOf(key);
  const module = name === null ? null : facts.api(name);
  return module !== null && sdk.over(module, target).state === 'absent';
}

/**
 * The way that keeps a missing API behind a test. Where some version of the target lacks its module, the module is loaded
 * behind a version test, however the use was written. Else a static import fails before any test runs, so it takes another
 * kind of import.
 */
function keeping({ keep }: Sdk, { key, static_import }: ApiUse, moduleLacked: boolean): Found['approved_way'] {
  if (moduleLacked) return { text: keep.load };
  return static_import ? keep.importWhole(key) : { text: keep.test };
}

/**
 * The approved way that leads away from an API that was removed: what its document names instead, when an agent may be sent
 * there (D-55), or that it is gone. Null: the way keeps the API, so following it loads the API's module.
 */
function wayElsewhere(sdk: Sdk, api: ApiFacts, facts: FactsPort, context: Context): string | null {
  if (api.removed.length === 0) return null;
  const words = policyWords(sdk.nouns);
  const replacement = replacementOf(sdk, api, facts, context);
  if (replacement !== null) return fill(words.replacement, { replacement });
  return api.gone === true ? words.gone : null;
}

/**
 * Whether what the file compares with is high enough for `api` (D-61): the versions that one comparison lets through have
 * the API. For an API that was removed, where the target still has versions with it, the number may instead be above the
 * lowest version of the target and not above the removal. A number that cannot be read covers every API, and one above
 * the newest line that the facts need, which is the newest that was released, covers none.
 */
function comparedEnough(sdk: Sdk, api: ApiFacts, versions: NonNullable<ApiUse['versions']>, target: string, { needed }: FactsPort): boolean {
  const newest = needed.at(-1) ?? Infinity;
  const removal = [...api.removed].sort(sdk.compare).at(-1);
  const keptBack = removal !== undefined && sdk.over({ added: api.removed, removed: [] }, target).state === 'absent';
  return versions.some((range) => {
    if (range === null) return true;
    const number = sdk.startOf(range);
    if (sdk.lineOf(number) > newest) return false;
    // A version above all that the target allows is judged by itself.
    if (sdk.over(api, sdk.narrowed(target, range) ?? range).state !== 'absent') return true;
    if (!keptBack) return false;
    return sdk.compare(number, sdk.startOf(target)) > 0 && sdk.compare(number, removal) <= 0;
  });
}

/** What was weighed before, for each set of comparisons: every use of one API in a file has the same answer. */
const weighed = new WeakMap<object, WeakMap<FactsPort, Map<string, boolean>>>();

function compared(sdk: Sdk, use: ApiUse, api: ApiFacts, facts: FactsPort, target: string): boolean {
  const { versions, key } = use;
  if (versions === undefined) return false;
  let byFacts = weighed.get(versions);
  if (byFacts === undefined) weighed.set(versions, (byFacts = new WeakMap()));
  let answers = byFacts.get(facts);
  if (answers === undefined) byFacts.set(facts, (answers = new Map()));
  const asked = `${sdk.platform}\n${target}\n${key}`;
  let answer = answers.get(asked);
  if (answer === undefined) answers.set(asked, (answer = comparedEnough(sdk, api, versions, target, facts)));
  return answer;
}

/** The finding that the API of a use is not in every version of the target that reaches it. */
function missing(sdk: Sdk, use: ApiUse, facts: FactsPort, context: Context): Found | 'pass' {
  const api = facts.api(use.key);
  const target = sdk.targetOf(context);
  const { guard } = use;
  if (api === null || target === null || guard?.kind === 'presence') return 'pass';
  // A version test lets only some versions through; where the target allows none of them, nothing is reached.
  const reached = guard?.kind === 'version' ? sdk.narrowed(target, guard.range) : target;
  if (reached === null) return 'pass';
  const found = sdk.over(api, reached);
  if (found.state !== 'absent') return 'pass';
  const words = policyWords(sdk.nouns);
  const lacking = found.lacking.join(', ');
  // From the highest removal on no version has the API.
  const since = [...api.removed].sort(sdk.compare).at(-1) ?? '';
  const statement =
    api.gone === true
      ? fill(words.goneFact, { api: use.key, since, lacking })
      : fill(api.lower_bound ? words.heldFact : words.missingFact, { api: use.key, lacking });
  const elsewhere = wayElsewhere(sdk, api, facts, context);
  return {
    found: guard?.kind === 'unread' || compared(sdk, use, api, facts, target) ? 'advice' : 'break',
    key: use.key,
    approved_way: elsewhere === null ? keeping(sdk, use, moduleLacked(sdk, use.key, facts, reached)) : { text: elsewhere },
    facts: [cited(statement, api)],
    ...sharedMark(sdk.shared(use.key)),
  };
}

/** Why availability cannot be said for these facts and this call, or null. */
function missingUnchecked(sdk: Sdk, facts: FactsPort, context: Context): ReturnType<Family['unchecked']> {
  if (sdk.targetOf(context) === null) return sdk.noTarget;
  return linesReady(facts) ? null : 'sdk_facts_missing';
}

/**
 * Since which line an API is stable that is experimental on the target's lines (D-62), read from the lines above the
 * target's, the newest first: the oldest that states it stable with no line after it that states another level. A line
 * that has the API and states no level takes nothing back, as where a document drops the mark of what is stable; a line
 * without the API ends the run. Null when no line of the run states it stable, or none is held.
 */
function stableSince(sdk: Sdk, said: ApiFacts): LaterLine | null {
  let since: LaterLine | null = null;
  for (const line of said.later ?? []) {
    if (line.absent === true) break;
    const level = sdk.levelOf(line);
    if (level === 'stable') since = line;
    else if (level !== null) break;
  }
  return since;
}

/**
 * The finding that `used`, or the module its level comes from, is experimental. `said` is what answers for the newer
 * lines, under the name `asked`: the API that is used, or its module. Where they call it stable, it is advice that says
 * since which line.
 */
function experimentalOf(
  sdk: Sdk,
  found: Found['found'],
  used: string,
  api: ApiFacts,
  { asked, said }: { readonly asked: string; readonly said: ApiFacts },
  facts: FactsPort,
  context: Context,
): Found {
  const words = policyWords(sdk.nouns);
  const { key, subject } = levelled(sdk, used, api);
  const replacement = replacementOf(sdk, api, facts, context);
  const statement = fill(words.experimentalFact, { subject, stability: String(api.stability), version: api.version });
  const since = stableSince(sdk, said);
  const stable = since === null ? [] : [cited(fill(words.stableFact, { subject: asked, line: String(sdk.lineOf(since.version)) }), since)];
  return {
    found: since === null ? found : 'advice',
    key,
    approved_way: { text: replacement === null ? words.anyWay : fill(words.replacement, { replacement }) },
    facts: [cited(statement, api), ...stable],
    ...sharedMark(sdk.shared(used)),
  };
}

/**
 * The finding on the module of a member, for its module's level. Where availability finds something for the member and
 * the approved way loads the module, following the way would be refused for that level, so it is told at once, whether or
 * not the member has a level of its own, and it is advice where the other finding is. Where availability finds nothing, a
 * member that no line of the target describes has its module's level, which no guard excuses, and so does a name that the
 * facts do not know at all, which is advice where it may be a type. A newer line that calls it stable makes it advice
 * (D-62): by the entry of the member where the member's level is in question, and by the module's where the name has none.
 */
function onModule(sdk: Sdk, use: ApiUse, facts: FactsPort, context: Context): Found | 'pass' {
  const module = sdk.moduleOf(use.key) ?? use.key;
  // A module that is used itself, and a name of no module, have no level but their own.
  const loaded = module === use.key ? null : facts.api(module);
  const api = facts.api(use.key);
  if (loaded === null || sdk.levelOf(loaded) !== 'experimental') return 'pass';
  // The making of an instance of a name that no fact knows stands beside the use of the name, which is judged.
  if (api === null && use.form === 'construct') return 'pass';
  const lacked = missingUnchecked(sdk, facts, context) === null ? missing(sdk, use, facts, context) : 'pass';
  if (api === null || lacked === 'pass') {
    if (!experimentalByModule(sdk, use.key, api, facts)) return 'pass';
    const later = api === null ? { asked: module, said: loaded } : { asked: use.key, said: api };
    return experimentalOf(sdk, api === null && use.maybe_type === true ? 'advice' : 'break', module, loaded, later, facts, context);
  }
  const later = { asked: module, said: loaded };
  return wayElsewhere(sdk, api, facts, context) === null ? experimentalOf(sdk, lacked.found, module, loaded, later, facts, context) : 'pass';
}

/** Whether all that a file takes of a whole import is stable, so that the level of its module is not what it uses (D-58). */
const takesStable = (sdk: Sdk, { members }: ApiUse, facts: FactsPort): boolean =>
  members?.every((key) => {
    const api = facts.api(key);
    return api !== null && sdk.levelOf(api) === 'stable';
  }) === true;

function experimental(sdk: Sdk, use: ApiUse, facts: FactsPort, context: Context): Decision {
  const api = facts.api(use.key);
  const own =
    api !== null && sdk.levelOf(api) === 'experimental' && !takesStable(sdk, use, facts)
      ? experimentalOf(sdk, 'break', use.key, api, { asked: use.key, said: api }, facts, context)
      : null;
  const module = onModule(sdk, use, facts, context);
  if (own === null) return module;
  // A level of the module's page is the module's finding already.
  return module === 'pass' || module.key === own.key ? own : { ...own, also: module };
}

/** The one rule on deprecation, over the marks of one source: a break when a replacement may be named, else advice. */
export function deprecation(sdk: Sdk, marks: Marks): Pick<Family, 'id' | 'platforms' | 'decide'> {
  return {
    id: 'atlas/deprecated-api',
    platforms: [sdk.platform],
    decide(use, facts, context): Decision {
      const marked = marks.of(use, facts);
      if (marked === null) return 'pass';
      const { key, subject, api } = marked;
      const level = sdk.levelOf(api);
      if (level !== 'deprecated' && level !== 'legacy') return 'pass';
      // A legacy API keeps working, so nothing is named in its place.
      const replacement = level === 'deprecated' && api.replacement !== null && marks.usable(api.replacement, facts, context) ? api.replacement : null;
      const words = policyWords(sdk.nouns);
      const statement = fill(marks.stated[level], { subject, api: key, version: api.version });
      return {
        found: replacement === null ? 'advice' : 'break',
        key,
        approved_way: { text: replacement === null ? marks.general[level] : marks.instead(use, replacement, facts, context) },
        facts: [cited(statement, api), ...(api.note === null ? [] : [cited(fill(words.noteFact, { note: api.note }), api)])],
        ...sharedMark(marks.shared(use, marked, facts)),
      };
    },
  };
}

/** The deprecations that the SDK's own facts state. */
function ownMarks(sdk: Sdk): Marks {
  const words = policyWords(sdk.nouns);
  return {
    of(use, facts) {
      const api = facts.api(use.key);
      return api === null ? null : { ...levelled(sdk, use.key, api), api };
    },
    stated: { deprecated: words.deprecatedFact, legacy: words.legacyFact },
    general: { deprecated: words.notDeprecated, legacy: words.legacy },
    usable: (key, facts, context) => usable(sdk, key, facts, context),
    instead({ key }, replacement, facts, context) {
      const sized = sdk.pairOf(key, replacement);
      return sized !== undefined && usable(sdk, sized, facts, context)
        ? fill(words.bySize, { replacement, sized })
        : fill(words.replacement, { replacement });
    },
    shared: ({ key }) => sdk.shared(key),
  };
}

/** The three families of an SDK: availability, experimental and deprecated. */
export function familiesOf(sdk: Sdk): readonly Family[] {
  return [
    {
      id: 'atlas/api-availability',
      platforms: [sdk.platform],
      unchecked: (facts, context) => missingUnchecked(sdk, facts, context),
      decide: (use, facts, context) => missing(sdk, use, facts, context),
    },
    {
      id: 'atlas/experimental-api',
      platforms: [sdk.platform],
      unchecked: () => null,
      decide: (use, facts, context) => experimental(sdk, use, facts, context),
    },
    { ...deprecation(sdk, ownMarks(sdk)), unchecked: () => null },
  ];
}
