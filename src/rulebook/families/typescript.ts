/**
 * The second part of `atlas/deprecated-api` (SDK-02, D-08, D-05; ADR 32 and ADR 33, both Proposed): what the project's
 * installed TypeScript library and type packages mark `@deprecated`. Their marks are facts of level deprecated, given to
 * the one decision on deprecation (`policy.ts`) with a statement and a general way of their own.
 *
 * The facts of the SDK have the last word on it: a key they document is its part's to decide and is passed over here. So
 * the two parts never find the same key, and a use gives one finding.
 */
import type { Catalog } from '../../fact-store/index.ts';
import { kept } from '../kept.ts';
import type { ApiFacts, Context, FactsPort, Family, TypeFactsPort } from './index.ts';
import { deprecation, usable } from './policy.ts';
import type { Marks, Sdk } from './sdk.ts';
import { fill, WORDING } from './wording.ts';

/** Members reached only through a value, which no import or global name gives (D-08). */
const ON_A_VALUE: ReadonlySet<string> = new Set(['instance_method', 'instance_property']);
/** What exists in types alone, so that no code can use it by name. */
const TYPE_ONLY: ReadonlySet<string> = new Set(['interface', 'type']);

type Rows = Pick<Catalog, 'sdks' | 'symbol'>;

/** The marks of the SDKs `ids`, those the catalog holds. A key that several declare is marked when one of them marks it. */
function typeFactsFrom(catalog: Rows, ids: readonly string[]): TypeFactsPort & Pick<FactsPort, 'isGlobal'> {
  const records = ids.flatMap((id) => catalog.sdks(id.slice(0, id.indexOf(':'))).filter((sdk) => sdk.id === id));
  const marks = new Map<string, ApiFacts | null>();
  const globals = new Map<string, boolean>();

  function read(key: string): ApiFacts | null {
    for (const sdk of records) {
      const row = catalog.symbol(sdk.id, key);
      if (row === undefined || row.stability !== '0' || ON_A_VALUE.has(row.kind)) continue;
      return {
        added: [],
        removed: [],
        stability: row.stability,
        stability_from: row.stabilityFrom,
        note: row.note,
        replacement: row.replacement,
        version: sdk.version,
        source: row.sourceUrl,
        read_at: sdk.readAt,
        lower_bound: false,
      };
    }
    return null;
  }

  return {
    sdks: records.map((sdk) => sdk.id),
    deprecated: (key) => kept(marks, key, () => read(key)),
    // The library keys its globals `lib#`, a type package `global#`.
    isGlobal: (name) =>
      kept(globals, name, () =>
        records.some((sdk) => {
          const row = catalog.symbol(sdk.id, `${sdk.platform === 'typescript' ? 'lib' : 'global'}#${name}`);
          return row !== undefined && !TYPE_ONLY.has(row.kind);
        }),
      ),
  };
}

/** `facts` with the marks of the project's SDKs beside Node's, and their globals among the names that are read. */
export function withTypeFacts(facts: FactsPort, catalog: Rows, sdks: readonly string[]): FactsPort {
  const types = typeFactsFrom(catalog, sdks);
  return { ...facts, types, isGlobal: (name) => facts.isGlobal(name) || types.isGlobal(name) };
}

/** The name of a global, whether the library or a type package declares it, or undefined for a key of a module. */
const globalName = (key: string): string | undefined => /^(?:global|lib)#(.*)$/s.exec(key)?.[1];

/** The files of the compiler's library that describe a browser. */
const BROWSER_LIBRARY = /\/lib\.(?:dom|webworker)(?:\.[a-z]+)*\.d\.ts$/;

/** Whether a browser may have the marked global too: the DOM library declares it, or the SDK has it as a global. */
function browsersMay({ source }: ApiFacts, key: string, facts: FactsPort): boolean {
  const name = globalName(key)?.split('.', 1)[0];
  return name !== undefined && (BROWSER_LIBRARY.test(source) || facts.api(`global#${name}`) !== null);
}

/** Whether an agent may be sent to `key`: by the SDK's tests where it documents the key, and else when nothing marks it. */
function usableInstead(sdk: Sdk, key: string, facts: FactsPort, context: Context): boolean {
  const name = globalName(key);
  const spellings = name === undefined ? [key] : [`lib#${name}`, `global#${name}`];
  const documented = spellings.find((each) => facts.api(each) !== null);
  if (documented !== undefined) return usable(sdk, documented, facts, context);
  return spellings.every((each) => (facts.types?.deprecated(each) ?? null) === null);
}

/** The keys under which a use of `key` may be marked. */
function markedUnder(key: string): readonly string[] {
  if (key.startsWith('global#')) return [`lib#${key.slice('global#'.length)}`, key];
  // A module that is only called `lib`, such as a path alias, is not the library.
  return key === 'lib' || key.startsWith('lib#') ? [] : [key];
}

/** The marks on a use, as the decision on deprecation reads them. */
const marksFor = (sdk: Sdk): Marks => ({
  of(use, { api: documented, types }) {
    if (types === undefined || documented(use.key) !== null) return null;
    for (const key of markedUnder(use.key)) {
      const api = types.deprecated(key);
      if (api !== null) return { key, subject: key, api };
    }
    return null;
  },
  // A mark says deprecated and no other level.
  stated: { deprecated: WORDING.markedFact, legacy: WORDING.markedFact },
  general: { deprecated: WORDING.notMarked, legacy: WORDING.notMarked },
  usable: (key, facts, context) => usableInstead(sdk, key, facts, context),
  instead: (_use, replacement) => fill(WORDING.replacement, { replacement }),
  shared: (use, { key, api }, facts) => browsersMay(api, key, facts) && sdk.shared(use.key),
});

/** The part of `atlas/deprecated-api` for the marks on uses of `sdk`. */
export const typescriptFamily = (sdk: Sdk): Family => ({
  ...deprecation(sdk, marksFor(sdk)),

  // Without the library of an installed compiler there are no TypeScript facts to speak of.
  unchecked: ({ types }) => (types?.sdks.some((id) => id.startsWith('typescript:')) === true ? null : 'typescript_facts_missing'),

  knows: ({ types }, key) => markedUnder(key).some((each) => (types?.deprecated(each) ?? null) !== null),
});
