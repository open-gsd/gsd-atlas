/**
 * The second part of `atlas/deprecated-api` (SDK-02, D-08, D-05; ADR 32 and ADR 33, both Proposed): what the project's
 * installed TypeScript library and type packages mark `@deprecated`. It is a break when the mark names a replacement that
 * may be used, and advice when it does not.
 *
 * Node's data has the last word on Node: a key it documents is its part's to decide and is passed over here. So the two
 * parts never find the same key, and a use gives one finding.
 */
import type { Catalog } from '../../fact-store/index.ts';
import type { ApiFacts, Context, Decision, FactsPort, Family, TypeFactsPort } from './index.ts';
import { cited, sharedOf, usable } from './node.ts';
import { fill, WORDING } from './wording.ts';

/** Members reached only through a value, which no import or global name gives (D-08). */
const ON_A_VALUE: ReadonlySet<string> = new Set(['instance_method', 'instance_property']);
/** What exists in types alone, so that no code can use it by name. */
const TYPE_ONLY: ReadonlySet<string> = new Set(['interface', 'type']);

/** How many answers about names one port holds: the names come from repository text. */
const KEPT_NAMES = 50_000;

type Rows = Pick<Catalog, 'sdks' | 'symbol'>;

function kept<T>(memo: Map<string, T>, key: string, read: () => T): T {
  const known = memo.get(key);
  if (known !== undefined) return known;
  if (memo.size >= KEPT_NAMES) memo.clear();
  const value = read();
  memo.set(key, value);
  return value;
}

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

/** Whether a browser may have the marked global too: the DOM library declares it, or Node's data has it as a global. */
function browsersMay({ source }: ApiFacts, key: string, facts: FactsPort): boolean {
  const name = globalName(key)?.split('.', 1)[0];
  return name !== undefined && (BROWSER_LIBRARY.test(source) || facts.api(`global#${name}`) !== null);
}

/** Whether an agent may be sent to `key`: by Node's tests where Node documents it, and else when nothing marks it. */
function usableInstead(key: string, facts: FactsPort, types: TypeFactsPort, context: Context): boolean {
  const name = globalName(key);
  const spellings = name === undefined ? [key] : [`lib#${name}`, `global#${name}`];
  const documented = spellings.find((each) => facts.api(each) !== null);
  if (documented !== undefined) return usable(documented, facts, context);
  return spellings.every((each) => types.deprecated(each) === null);
}

/** The keys under which a use of `key` may be marked. */
export function markedUnder(key: string): readonly string[] {
  if (key.startsWith('global#')) return [`lib#${key.slice('global#'.length)}`, key];
  // A module that is only called `lib`, such as a path alias, is not the library.
  return key === 'lib' || key.startsWith('lib#') ? [] : [key];
}

export const TYPESCRIPT_FAMILY: Family = {
  id: 'atlas/deprecated-api',
  platforms: ['node'],

  // Without the library of an installed compiler there are no TypeScript facts to speak of.
  unchecked: ({ types }) => (types?.sdks.some((id) => id.startsWith('typescript:')) === true ? null : 'typescript_facts_missing'),

  decide(use, facts, context): Decision {
    const { types } = facts;
    if (types === undefined || facts.api(use.key) !== null) return 'pass';
    for (const key of markedUnder(use.key)) {
      const api = types.deprecated(key);
      if (api === null) continue;
      const replacement = api.replacement !== null && usableInstead(api.replacement, facts, types, context) ? api.replacement : null;
      const statement = fill(WORDING.markedFact, { api: key, version: api.version });
      return {
        found: replacement === null ? 'advice' : 'break',
        key,
        approved_way: { text: replacement === null ? WORDING.notMarked : fill(WORDING.replacement, { replacement }) },
        facts: [cited(statement, api), ...(api.note === null ? [] : [cited(fill(WORDING.noteFact, { note: api.note }), api)])],
        ...(browsersMay(api, key, facts) ? sharedOf(use.key) : {}),
      };
    }
    return 'pass';
  },
};
