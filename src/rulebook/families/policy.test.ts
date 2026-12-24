/**
 * The decisions of the built-in families, on one table for two SDKs (D-60; ADR 32, Proposed): Node's description, and one
 * of an SDK invented here, which writes its keys, versions, levels, targets and words its own way. A case names what it is
 * about once, each SDK writes it in its form, and both must say the same. So a decision that takes one SDK's form for
 * granted, or that a change makes differ between them, fails here.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ApiUse } from '../uses/analyse.ts';
import type { ApiFacts, Context, FactsPort, Found } from './index.ts';
import { NODE } from './node.ts';
import { familiesOf } from './policy.ts';
import type { Level, Sdk } from './sdk.ts';
import { fill, policyWords } from './wording.ts';

/** The parts of the one invented module, and a name that another platform has too. */
type Name = 'module' | 'spin' | 'turn' | 'wheel' | 'wheelSpin' | 'shared' | 'sharedTurn';

/** How one SDK writes what the cases are about. */
interface Written {
  readonly sdk: Sdk;
  readonly key: Readonly<Record<Name, string>>;
  readonly level: Readonly<Record<Level, string>>;
  readonly version: (number: number) => string;
  /** The target of a project that runs on `number` and every later version. */
  readonly from: (number: number) => string;
  /** The range of a version test that lets `number` and every later version through. */
  readonly tested: (number: number) => string;
}

const NODE_WRITTEN: Written = {
  sdk: NODE,
  key: {
    module: 'node:gears',
    spin: 'node:gears#spin',
    turn: 'node:gears#turn',
    wheel: 'node:gears#Wheel',
    wheelSpin: 'node:gears#Wheel.spin',
    shared: 'global#frob',
    sharedTurn: 'global#frobNew',
  },
  level: { stable: '2', experimental: '1.1', deprecated: '0', legacy: '3' },
  version: (number) => `${String(number)}.0.0`,
  from: (number) => `>=${String(number)}.0.0`,
  tested: (number) => `>=${String(number)}.0.0`,
};

/** A target and a tested range are both the lowest version they allow, as one whole number. */
const GIZMO: Sdk = {
  platform: 'gizmo',
  nouns: { sdk: 'Gizmo', target: '`minimum`' },
  targetOf: ({ engines }) => engines,
  noTarget: 'engines_range_missing',
  levelOf: ({ stability }) =>
    stability === 'ready' ? 'stable' : stability === 'beta' ? 'experimental' : stability === 'old' ? 'deprecated' : stability === 'aged' ? 'legacy' : null,
  moduleOf: (key) => (key.startsWith('world.') ? null : (key.split('/', 1)[0] as string)),
  holdersOf: (key) => {
    const [module, member = ''] = key.split('/');
    const parts = member.split('.');
    return parts.slice(1).map((_, at) => `${String(module)}/${parts.slice(0, parts.length - 1 - at).join('.')}`);
  },
  over: ({ added, removed }, target) => {
    const [minimum, first] = [Number(target), Math.min(...added.map(Number))];
    const lacking = [...(minimum < first ? [`below ${String(first)}`] : []), ...removed.map((version) => `from ${version}`)];
    return lacking.length === 0 ? { state: 'present' } : { state: 'absent', lacking };
  },
  narrowed: (target, range) => String(Math.max(Number(target), Number(range))),
  compare: (a, b) => Number(a) - Number(b),
  shared: (key) => key.startsWith('world.'),
  sharedWords: () => '{way} Elsewhere this is only advice.',
  replaceable: () => false,
  pairOf: () => undefined,
  keepWay: (_use, moduleLacked) => ({ text: moduleLacked ? 'Fetch the gadget first.' : 'Ask the gadget first.' }),
};

const GIZMO_WRITTEN: Written = {
  sdk: GIZMO,
  key: {
    module: 'Gadgets',
    spin: 'Gadgets/spin',
    turn: 'Gadgets/turn',
    wheel: 'Gadgets/Wheel',
    wheelSpin: 'Gadgets/Wheel.spin',
    shared: 'world.frob',
    sharedTurn: 'world.frobNew',
  },
  level: { stable: 'ready', experimental: 'beta', deprecated: 'old', legacy: 'aged' },
  version: String,
  from: String,
  tested: String,
};

/** What the facts hold of one name. Unsaid: stable since version 1. */
interface Entry {
  readonly added?: number;
  readonly removed?: number;
  readonly level?: Level;
  readonly replacement?: Name;
  readonly gone?: true;
}

interface Case {
  readonly name: string;
  readonly facts: Partial<Record<Name, Entry>>;
  /** The name the file uses. Unsaid: `spin`. */
  readonly uses?: Name;
  readonly guard?: 'presence' | 'unread' | { readonly from: number };
  /** The members a whole import of the module takes. */
  readonly takes?: readonly Name[];
  /** Null: the project says nothing. Unsaid: version 3 on. */
  readonly target?: null;
  /** No line of the facts is held. */
  readonly unheld?: true;
  /** What availability, experimental and deprecated say. */
  readonly says: readonly [string, string, string];
  /** Why availability is not checked. */
  readonly unchecked?: 'sdk_facts_missing' | 'engines_range_missing';
}

const MODULE: Entry = {};
const BETA_MODULE: Entry = { level: 'experimental' };
const LATER: Entry = { added: 4 };

const CASES: readonly Case[] = [
  { name: 'in the whole target', facts: { module: MODULE, spin: {} }, says: ['pass', 'pass', 'pass'] },
  { name: 'missing in a part', facts: { module: MODULE, spin: LATER }, says: ['break spin: keep', 'pass', 'pass'] },
  { name: 'missing with its module', facts: { module: LATER, spin: LATER }, says: ['break spin: load', 'pass', 'pass'] },
  { name: 'missing behind a presence test', facts: { module: MODULE, spin: LATER }, guard: 'presence', says: ['pass', 'pass', 'pass'] },
  { name: 'missing behind a test that cannot be read', facts: { module: MODULE, spin: LATER }, guard: 'unread', says: ['advice spin: keep', 'pass', 'pass'] },
  { name: 'missing behind a version test that keeps the older away', facts: { module: MODULE, spin: LATER }, guard: { from: 4 }, says: ['pass', 'pass', 'pass'] },
  { name: 'missing behind a version test that lets the older through', facts: { module: MODULE, spin: LATER }, guard: { from: 2 }, says: ['break spin: keep', 'pass', 'pass'] },
  {
    name: 'removed, with a replacement that may be used',
    facts: { module: MODULE, spin: { removed: 5, replacement: 'turn' }, turn: {} },
    says: ['break spin: use turn', 'pass', 'pass'],
  },
  {
    name: 'removed, with a replacement that may not be used',
    facts: { module: MODULE, spin: { removed: 5, replacement: 'turn' }, turn: LATER },
    says: ['break spin: keep', 'pass', 'pass'],
  },
  { name: 'gone, with nothing to use instead', facts: { module: MODULE, spin: { removed: 2, gone: true } }, says: ['break spin: gone', 'pass', 'pass'] },
  { name: 'experimental itself', facts: { module: MODULE, spin: { level: 'experimental' } }, says: ['pass', 'break spin: any stable', 'pass'] },
  { name: 'experimental by its module', facts: { module: BETA_MODULE }, says: ['pass', 'break module: any stable', 'pass'] },
  {
    name: 'below a known member of an experimental module',
    facts: { module: BETA_MODULE, wheel: {} },
    uses: 'wheelSpin',
    says: ['pass', 'pass', 'pass'],
  },
  {
    name: 'a whole import of stable members',
    facts: { module: BETA_MODULE, spin: {}, turn: {} },
    uses: 'module',
    takes: ['spin', 'turn'],
    says: ['pass', 'pass', 'pass'],
  },
  {
    name: 'a whole import with an experimental member',
    facts: { module: BETA_MODULE, spin: {}, turn: { level: 'experimental' } },
    uses: 'module',
    takes: ['spin', 'turn'],
    says: ['pass', 'break module: any stable', 'pass'],
  },
  {
    name: 'deprecated, with a replacement that may be used',
    facts: { module: MODULE, spin: { level: 'deprecated', replacement: 'turn' }, turn: {} },
    says: ['pass', 'pass', 'break spin: use turn'],
  },
  {
    name: 'deprecated, with a replacement that may not be used',
    facts: { module: MODULE, spin: { level: 'deprecated', replacement: 'turn' }, turn: { level: 'deprecated' } },
    says: ['pass', 'pass', 'advice spin: not deprecated'],
  },
  { name: 'deprecated, with no replacement', facts: { module: MODULE, spin: { level: 'deprecated' } }, says: ['pass', 'pass', 'advice spin: not deprecated'] },
  { name: 'legacy', facts: { module: MODULE, spin: { level: 'legacy', replacement: 'turn' }, turn: {} }, says: ['pass', 'pass', 'advice spin: newer'] },
  {
    name: 'shared with another platform',
    facts: { shared: { level: 'deprecated', replacement: 'sharedTurn' }, sharedTurn: {} },
    uses: 'shared',
    says: ['pass', 'pass', 'break shared (shared): use sharedTurn'],
  },
  { name: 'unknown', facts: { module: MODULE }, says: ['pass', 'pass', 'pass'] },
  { name: 'no facts', facts: {}, unheld: true, says: ['pass', 'pass', 'pass'], unchecked: 'sdk_facts_missing' },
  {
    name: 'no target',
    facts: { module: MODULE, spin: { added: 4, level: 'deprecated', replacement: 'turn' }, turn: LATER },
    target: null,
    says: ['pass', 'pass', 'break spin: use turn'],
    unchecked: 'engines_range_missing',
  },
];

const factsOf = (written: Written, { facts, unheld }: Case): FactsPort => {
  const apis = new Map(
    Object.entries(facts).map(([name, { added = 1, removed, level = 'stable', replacement, gone }]) => {
      const api: ApiFacts = {
        added: [written.version(added)],
        removed: removed === undefined ? [] : [written.version(removed)],
        stability: gone === true ? null : written.level[level],
        stability_from: 'own',
        note: null,
        replacement: replacement === undefined ? null : written.key[replacement],
        version: written.version(6),
        source: 'https://docs.example.invalid/gears.json',
        read_at: '2026-12-24T08:00:00.000Z',
        lower_bound: false,
        ...(gone === true ? { gone } : {}),
      };
      return [written.key[name as Name], api] as const;
    }),
  );
  return {
    ready: unheld === true ? [] : [3, 4, 5, 6],
    needed: [3, 4, 5, 6],
    api: (key) => apis.get(key) ?? null,
    isNodeModule: () => false,
    isGlobal: () => false,
  };
};

const useOf = (written: Written, { uses = 'spin', guard, takes }: Case): ApiUse => ({
  key: written.key[uses],
  form: takes === undefined ? 'member' : 'module_import',
  span: { startLine: 0, startColumn: 0, endLine: 0, endColumn: 1 },
  expression: null,
  in_error: false,
  static_import: true,
  guard: guard === undefined ? null : typeof guard === 'string' ? { kind: guard } : { kind: 'version', range: written.tested(guard.from) },
  loaded: written.key.module,
  within: [],
  ...(takes === undefined ? {} : { members: takes.map((name) => written.key[name]) }),
});

/** A finding in the words of a case: what it found, under which name, and where it sends an agent. */
function toldAs(written: Written, use: ApiUse, { found, key, shared, approved_way: { text } }: Found): string {
  const { sdk, key: keys } = written;
  const words = policyWords(sdk.nouns);
  const names = Object.keys(keys) as Name[];
  const named = names.find((name) => keys[name] === key);
  const replaced = names.find((name) => text === fill(words.replacement, { replacement: keys[name] }));
  const ways: readonly (readonly [string, string])[] = [
    [words.gone, 'gone'],
    [words.anyWay, 'any stable'],
    [words.notDeprecated, 'not deprecated'],
    [words.legacy, 'newer'],
    [sdk.keepWay(use, true).text, 'load'],
    [sdk.keepWay(use, false).text, 'keep'],
  ];
  const way = replaced === undefined ? ways.find(([said]) => said === text)?.[1] : `use ${replaced}`;
  return `${found} ${String(named)}${shared === true ? ' (shared)' : ''}: ${String(way)}`;
}

/** What the three families of one SDK say of one case, and every sentence of a finding. */
function judged(written: Written, one: Case) {
  const facts = factsOf(written, one);
  const use = useOf(written, one);
  const context: Context = { engines: one.target === null ? null : written.from(3) };
  const families = familiesOf(written.sdk);
  const decisions = families.map((family) => family.decide(use, facts, context));
  return {
    says: decisions.map((found) => (found === 'pass' ? 'pass' : toldAs(written, use, found))),
    sentences: decisions.flatMap((found) => (found === 'pass' ? [] : [found.approved_way.text, ...found.facts.map((fact) => fact.statement)])),
    unchecked: families.map((family) => family.unchecked(facts, context)),
  };
}

test('the same cases for every SDK', () => {
  for (const one of CASES) {
    for (const written of [NODE_WRITTEN, GIZMO_WRITTEN]) {
      const at = `${written.sdk.platform}: ${one.name}`;
      const { says, unchecked } = judged(written, one);
      assert.deepEqual(says, one.says, at);
      assert.deepEqual(unchecked, [one.unchecked ?? null, null, null], at);
    }
  }
});

test('what a finding says of another SDK names that SDK, and nothing of Node', () => {
  const sentences = CASES.flatMap((one) => judged(GIZMO_WRITTEN, one).sentences);
  assert.ok(sentences.some((said) => said.includes('in Gizmo 6.')));
  assert.ok(sentences.some((said) => said.startsWith('Gizmo removed this API.') && said.includes('`minimum`')));
  assert.deepEqual(
    sentences.filter((said) => /node|engines/i.test(said)),
    [],
  );
});

test('each SDK’s families carry its platform', () => {
  assert.deepEqual(
    familiesOf(GIZMO).map(({ id, platforms }) => [id, platforms]),
    ['atlas/api-availability', 'atlas/experimental-api', 'atlas/deprecated-api'].map((id) => [id, ['gizmo']]),
  );
});
