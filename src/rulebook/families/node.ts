/**
 * The three families about Node's APIs (RULE-01, PROF-06; ADR 32 decisions 4, 5 and 7, Proposed). Each is a pure function
 * of one use and the facts:
 *
 * - available in the whole `engines` range, unless a proven guard keeps the older versions away (D-07, D-03);
 * - not experimental, at any sub-level (D-01);
 * - not deprecated when a replacement is named; without one, and for a Legacy API, it is advice (D-05).
 *
 * A replacement is named as the approved way only when it passes the same three tests (PROF-06); a built-in of JavaScript's
 * own, which Node gives no level, only when every allowed version has it (D-53). A finding about a global that browsers
 * have too says so, and the judge decides by the file (D-54).
 *
 * What is not known is never a finding, but for one level: a name that no document has an entry for, in a module that is
 * experimental on the range, has the module's level (D-57). In a TypeScript file such a name may be a type, so an import of
 * it blocks only where the file shows a value, and is advice otherwise.
 */
import { compare } from 'semver';

import { availabilityOver } from '../node-range.ts';
import type { Availability } from '../node-range.ts';
import type { ApiUse } from '../uses/analyse.ts';
import { guardedRange } from '../uses/node-runtime.ts';
import type { ApiFacts, Context, Decision, Fact, FactsPort, Family, Found } from './index.ts';
import { fill, WORDING } from './wording.ts';

const EXPERIMENTAL = 1;
const STABLE = 2;
const DEPRECATED = 0;
const LEGACY = 3;

/** The level without its sub-level, or null when unknown. */
const levelOf = ({ stability }: ApiFacts): number | null => (stability === null ? null : Math.floor(Number(stability)));

/** The module of a Node key. A global has no module, so it stands for itself. */
const moduleOf = (key: string): string => (key.startsWith('node:') ? key.replace(/#.*$/s, '') : key);

/** Whether the facts hold every line the range needs. Without one of them, nothing can be said to be missing. */
const linesReady = ({ needed, ready }: FactsPort): boolean => needed.length > 0 && needed.every((line) => ready.includes(line));

/** Whether the facts hold every line of the range itself, which is what says whether the whole range has an API. */
const reachedReady = ({ reached, needed, ready }: FactsPort): boolean => {
  const lines = reached ?? needed;
  return lines.length > 0 && lines.every((line) => ready.includes(line));
};

/** The nearest member that holds the member of `key` and that the facts know, or null. */
function knownAbove(key: string, facts: FactsPort): ApiFacts | null {
  const hash = key.indexOf('#');
  for (let at = key.lastIndexOf('.'); hash !== -1 && at > hash; at = key.lastIndexOf('.', at - 1)) {
    const api = facts.api(key.slice(0, at));
    if (api !== null) return api;
  }
  return null;
}

/**
 * Whether no document of the range's own lines describes the member of `key` while its module is experimental there, so
 * that the module's level is the member's. With a line of the range missing, that line might describe it. A name that the
 * facts do not know at all (`api` is null) is described by none, unless they know what holds it, whose answer is its own.
 */
function experimentalByModule(key: string, api: ApiFacts | null, facts: FactsPort): boolean {
  const said = api ?? knownAbove(key, facts);
  if ((said !== null && said.undescribed !== true) || !reachedReady(facts)) return false;
  const module = moduleOf(key);
  const holder = module === key ? null : facts.api(module);
  return holder !== null && levelOf(holder) === EXPERIMENTAL;
}

/** The globals that Node alone has. Every other global may be a browser's too. */
const OWN_GLOBALS: ReadonlySet<string> = new Set([
  'Buffer',
  '__dirname',
  '__filename',
  'clearImmediate',
  'exports',
  'global',
  'module',
  'process',
  'require',
  'setImmediate',
]);

/**
 * The globals of Node's own that a file may replace by giving the name a value, as with a `Buffer` of a package. The
 * loader, `process` and the module's own objects are not among them.
 */
const REPLACEABLE: ReadonlySet<string> = new Set([...OWN_GLOBALS].filter((name) => !['exports', 'module', 'process', 'require'].includes(name)));

/** Whether a use is of the file's own thing under such a name, of which the built-in rules say nothing. */
export const isReplaced = ({ key, assigned }: ApiUse): boolean => {
  const name = /^global#([^.#]*)/.exec(key)?.[1];
  return assigned === true && name !== undefined && REPLACEABLE.has(name);
};

/** The members of `import.meta` that no browser has, so they are judged in every file (D-56). */
const OWN_META: ReadonlySet<string> = new Set(['main', 'dirname', 'filename']);

/** Marks the decision about a global that browsers have too, or about a member of one (D-54). */
export const sharedOf = (key: string): { readonly shared?: true } => {
  const meta = /^global#import\.meta\.([^.#]*)/.exec(key)?.[1];
  if (meta !== undefined) return OWN_META.has(meta) ? {} : { shared: true };
  const name = /^global#([^.#]*)/.exec(key)?.[1];
  return name === undefined || OWN_GLOBALS.has(name) ? {} : { shared: true };
};

const over = ({ added, removed }: ApiFacts, engines: string): Availability => availabilityOver({ added, removed, engines });

/** Whether every version the range allows has the built-in of `key`; false for a key that is none. */
function builtinEverywhere(key: string, facts: FactsPort, { engines }: Context): boolean {
  const since = facts.builtinSince?.(key) ?? null;
  // Without a range there is no target that could lack it.
  return since !== null && (engines === null || availabilityOver({ added: [since], removed: [], engines }).state === 'present');
}

/**
 * Whether an agent may be sent to `key`: it is known, no level speaks against it, and it is not missing where the range
 * reaches. It asks no family, so two APIs that name each other do not go round.
 */
export function usable(key: string, facts: FactsPort, context: Context): boolean {
  const { engines } = context;
  const api = facts.api(key);
  if (api === null) return builtinEverywhere(key, facts, context);
  // No agent is sent to an API that Node has removed, whichever versions the range allows.
  if (api.gone === true) return false;
  const level = levelOf(api);
  if (level !== null && level !== STABLE) return false;
  if (experimentalByModule(key, api, facts)) return false;
  // Without a range there is no target that could lack it.
  return engines === null || (reachedReady(facts) && over(api, engines).state !== 'absent');
}

const replacementOf = (api: ApiFacts, facts: FactsPort, context: Context): string | null =>
  api.replacement !== null && usable(api.replacement, facts, context) ? api.replacement : null;

/**
 * From what makes an instance out of content to what makes one of a size, where a constructor did both. Node's note on
 * such a constructor is a list, which the reader of notes does not read, so the pair is Atlas's own.
 */
const BY_SIZE: ReadonlyMap<string, string> = new Map([['global#Buffer.from', 'global#Buffer.alloc']]);

/** The words that send an agent to `replacement` instead of `key`. */
function instead(key: string, replacement: string, facts: FactsPort, context: Context): string {
  const sized = key.endsWith('.new') ? BY_SIZE.get(replacement) : undefined;
  return sized !== undefined && usable(sized, facts, context)
    ? fill(WORDING.bySize, { replacement, sized })
    : fill(WORDING.replacement, { replacement });
}

export function cited(statement: string, { source, version, read_at }: ApiFacts): Fact {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(read_at)?.[0];
  return { statement, citation: { source, url: source, read_at_version: version, ...(day === undefined ? {} : { read_at: day }) } };
}

/** What a finding about a level names: the module when the level is its page's, so that one exception covers it. */
function levelled(key: string, api: ApiFacts): { readonly key: string; readonly subject: string } {
  const named = api.stability_from === 'page' ? moduleOf(key) : key;
  return { key: named, subject: named === key ? key : fill(WORDING.comesFrom, { api: key, module: named }) };
}

const MEMBER = /^[A-Za-z_$][\w$]*$/;

/**
 * Whether some version of `range` lacks the whole module of `key`, so that no test for a member helps. A global has no
 * module, and of a module that no fact knows nothing is said.
 */
function moduleLacked(key: string, facts: FactsPort, range: string): boolean {
  const module = key.startsWith('node:') ? facts.api(moduleOf(key)) : null;
  return module !== null && over(module, range).state === 'absent';
}

/**
 * Where the module itself is not there, the way is to load it behind a version test, however the use was written. Else a
 * static import fails before any test runs, so its approved way is another kind of import.
 */
function availableWay({ key, static_import }: ApiUse, facts: FactsPort, range: string): { readonly text: string; readonly example?: string } {
  if (moduleLacked(key, facts, range)) return { text: WORDING.loadThenTest };
  if (!static_import) return { text: WORDING.availability };
  const hash = key.indexOf('#');
  if (hash === -1) return { text: WORDING.loadThenTest };
  const member = key.slice(hash + 1);
  const example = fill(WORDING.importThenTestExample, { module: key.slice(0, hash), member });
  return { text: WORDING.importThenTest, ...(MEMBER.test(member) ? { example } : {}) };
}

/** The highest of `versions`: from that one on no version has the API. */
const lastOf = (versions: readonly string[]): string => [...versions].sort(compare).at(-1) ?? '';

/**
 * The approved way that leads away from an API that Node removed: what it names instead, when an agent may be sent there
 * (D-55), or that it is gone. Null: the way keeps the API, so following it loads the API's module.
 */
function wayElsewhere(api: ApiFacts, facts: FactsPort, context: Context): string | null {
  if (api.removed.length === 0) return null;
  const replacement = replacementOf(api, facts, context);
  if (replacement !== null) return fill(WORDING.replacement, { replacement });
  return api.gone === true ? WORDING.gone : null;
}

/** The approved way of an API that is not in the whole `range`. */
function missingWay(use: ApiUse, api: ApiFacts, facts: FactsPort, context: Context, range: string): { readonly text: string; readonly example?: string } {
  const text = wayElsewhere(api, facts, context);
  return text === null ? availableWay(use, facts, range) : { text };
}

const availability: Family = {
  id: 'atlas/api-availability',
  platforms: ['node'],

  unchecked(facts, { engines }) {
    if (engines === null) return 'engines_range_missing';
    return linesReady(facts) ? null : 'sdk_facts_missing';
  },

  decide(use, facts, context): Decision {
    const { engines } = context;
    const api = facts.api(use.key);
    const { guard } = use;
    if (api === null || engines === null || guard?.kind === 'presence') return 'pass';
    // A version test lets only some versions through; where the range allows none of them, nothing is reached.
    const range = guard?.kind === 'version' ? guardedRange(engines, guard.range) : engines;
    if (range === null) return 'pass';
    const found = over(api, range);
    if (found.state !== 'absent') return 'pass';
    const lacking = found.lacking.join(', ');
    const statement =
      api.gone === true
        ? fill(WORDING.goneFact, { api: use.key, since: lastOf(api.removed), lacking })
        : fill(api.lower_bound ? WORDING.heldFact : WORDING.missingFact, { api: use.key, lacking });
    return {
      found: guard?.kind === 'unread' ? 'advice' : 'break',
      key: use.key,
      approved_way: missingWay(use, api, facts, context, range),
      facts: [cited(statement, api)],
      ...sharedOf(use.key),
    };
  },
};

/** The finding that `used`, or the module its level comes from, is experimental. */
function experimentalOf(found: Found['found'], used: string, api: ApiFacts, facts: FactsPort, context: Context): Found {
  const { key, subject } = levelled(used, api);
  const replacement = replacementOf(api, facts, context);
  const statement = fill(WORDING.experimentalFact, { subject, stability: String(api.stability), version: api.version });
  return {
    found,
    key,
    approved_way: { text: replacement === null ? WORDING.anyWay : fill(WORDING.replacement, { replacement }) },
    facts: [cited(statement, api)],
    ...sharedOf(used),
  };
}

/**
 * The finding on the module of a member, for its module's level. Where availability finds something for the member and
 * the approved way loads the module, following the way would be refused for that level, so it is told at once, whether or
 * not the member has a level of its own, and it is advice where the other finding is. Where availability finds nothing, a
 * member that no line of the range describes has its module's level, which no guard excuses, and so does a name that the
 * facts do not know at all, which is advice where it may be a type of TypeScript's.
 */
function onModule(use: ApiUse, facts: FactsPort, context: Context): Found | 'pass' {
  const module = moduleOf(use.key);
  // A module that is used itself, and a global, have no level but their own.
  const loaded = module === use.key ? null : facts.api(module);
  const api = facts.api(use.key);
  if (loaded === null || levelOf(loaded) !== EXPERIMENTAL) return 'pass';
  // The making of an instance of a name that no fact knows stands beside the use of the name, which is judged.
  if (api === null && use.form === 'construct') return 'pass';
  const missing = availability.unchecked(facts, context) === null ? availability.decide(use, facts, context) : 'pass';
  if (api === null || missing === 'pass') {
    if (!experimentalByModule(use.key, api, facts)) return 'pass';
    return experimentalOf(api === null && use.maybe_type === true ? 'advice' : 'break', module, loaded, facts, context);
  }
  return wayElsewhere(api, facts, context) === null ? experimentalOf(missing.found, module, loaded, facts, context) : 'pass';
}

/** Whether all that a file takes of a whole import is stable, so that the level of its module is not what it uses (D-58). */
const takesStable = ({ members }: ApiUse, facts: FactsPort): boolean =>
  members?.every((key) => {
    const api = facts.api(key);
    return api !== null && levelOf(api) === STABLE;
  }) === true;

const experimental: Family = {
  id: 'atlas/experimental-api',
  platforms: ['node'],
  unchecked: () => null,

  decide(use, facts, context): Decision {
    const api = facts.api(use.key);
    const own = api !== null && levelOf(api) === EXPERIMENTAL && !takesStable(use, facts) ? experimentalOf('break', use.key, api, facts, context) : null;
    const module = onModule(use, facts, context);
    if (own === null) return module;
    // A level of the module's page is the module's finding already.
    return module === 'pass' || module.key === own.key ? own : { ...own, also: module };
  },
};

const deprecated: Family = {
  id: 'atlas/deprecated-api',
  platforms: ['node'],
  unchecked: () => null,

  decide(use, facts, context): Decision {
    const api = facts.api(use.key);
    const level = api === null ? null : levelOf(api);
    if (api === null || (level !== DEPRECATED && level !== LEGACY)) return 'pass';
    const { key, subject } = levelled(use.key, api);
    const replacement = level === DEPRECATED ? replacementOf(api, facts, context) : null;
    const statement = fill(level === DEPRECATED ? WORDING.deprecatedFact : WORDING.legacyFact, { subject, version: api.version });
    const general = level === DEPRECATED ? WORDING.notDeprecated : WORDING.legacy;
    return {
      found: replacement === null ? 'advice' : 'break',
      key,
      approved_way: { text: replacement === null ? general : instead(use.key, replacement, facts, context) },
      facts: [cited(statement, api), ...(api.note === null ? [] : [cited(fill(WORDING.noteFact, { note: api.note }), api)])],
      ...sharedOf(use.key),
    };
  },
};

export const NODE_FAMILIES: readonly Family[] = [availability, experimental, deprecated];
