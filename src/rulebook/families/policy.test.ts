/**
 * The decisions of the built-in families, on one table for two SDKs (D-60; ADR 32, Proposed): Node's description, and one
 * of an SDK invented here, which writes its keys, versions, levels, targets and words its own way. A case names what it is
 * about once, each SDK writes it in its form, and both must say the same. So a decision that takes one SDK's form for
 * granted, or that a change makes differ between them, fails here. A change to any branch of `policy.ts` must fail a case.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ApiUse } from '../uses/analyse.ts';
import type { ApiFacts, Context, FactsPort, Found } from './index.ts';
import { NODE } from './node.ts';
import { deprecation, familiesOf, inTarget, usableMarked } from './policy.ts';
import type { Level, Marks, Sdk } from './sdk.ts';
import { fill, policyWords } from './wording.ts';

/**
 * The parts of the one invented module, two names that another platform has too, a built-in of the language, and three
 * makers of which the deprecated one has a second way by size.
 */
type Name =
  | 'module'
  | 'spin'
  | 'turn'
  | 'wheel'
  | 'wheelSpin'
  | 'wheelSpinFast'
  | 'shared'
  | 'sharedTurn'
  | 'builtin'
  | 'maker'
  | 'from'
  | 'sized';

/** How one SDK writes what the cases are about. */
interface Written {
  readonly sdk: Sdk;
  readonly key: Readonly<Record<Name, string>>;
  readonly level: Readonly<Record<Level, string>>;
  readonly version: (number: number) => string;
  /** The target of a project that runs on `number` and every later version, or every later one below `below`. */
  readonly from: (number: number, below?: number) => string;
  /** The range of a version test, and of a compared version, that lets `number` and every later version through. */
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
    wheelSpinFast: 'node:gears#Wheel.spin.fast',
    shared: 'global#frob',
    sharedTurn: 'global#frobNew',
    builtin: 'Array.isArray',
    maker: 'global#Buffer.new',
    from: 'global#Buffer.from',
    sized: 'global#Buffer.alloc',
  },
  level: { stable: '2', experimental: '1.1', deprecated: '0', legacy: '3' },
  version: (number) => `${String(number)}.0.0`,
  from: (number, below) => `>=${String(number)}.0.0${below === undefined ? '' : ` <${String(below)}.0.0`}`,
  tested: (number) => `>=${String(number)}.0.0`,
};

/** A target is `minimum` or `minimum<below`, in whole numbers, and a tested range is the lowest version it allows. */
const GIZMO: Sdk = {
  platform: 'gizmo',
  nouns: { sdk: 'Gizmo', target: '`minimum`' },
  targetOf: ({ engines }) => engines,
  noTarget: 'engines_range_missing',
  levelOf: ({ stability }) =>
    stability === 'ready' ? 'stable' : stability === 'beta' ? 'experimental' : stability === 'old' ? 'deprecated' : stability === 'aged' ? 'legacy' : null,
  moduleOf: (key) => (/^(world|core)\./.test(key) ? null : (key.split('/', 1)[0] as string)),
  holdersOf: (key) => {
    const [module, member = ''] = key.split('/');
    const parts = member.split('.');
    return parts.slice(1).map((_, at) => `${String(module)}/${parts.slice(0, parts.length - 1 - at).join('.')}`);
  },
  over: ({ added, removed }, target) => {
    const [minimum = 0, below = Infinity] = target.split('<').map(Number);
    const first = Math.min(...added.map(Number));
    // A removal that the target does not reach takes nothing from it.
    const reached = removed.filter((version) => Number(version) < below);
    const lacking = [...(minimum < first ? [`below ${String(first)}`] : []), ...reached.map((version) => `from ${version}`)];
    return lacking.length === 0 ? { state: 'present' } : { state: 'absent', lacking };
  },
  narrowed: (target, range) => {
    const [minimum = 0, below = Infinity] = target.split('<').map(Number);
    const [lowest = 0, under = Infinity] = range.split('<').map(Number);
    const [from, to] = [Math.max(minimum, lowest), Math.min(below, under)];
    if (from >= to) return null;
    return `${String(from)}${to === Infinity ? '' : `<${String(to)}`}`;
  },
  startOf: (range) => range.split('<')[0] as string,
  lineOf: Number,
  compare: (a, b) => Number(a) - Number(b),
  shared: (key) => key.startsWith('world.'),
  sharedWords: () => '{way} Elsewhere this is only advice.',
  replaceable: () => false,
  pairOf: (key, replacement) => (key.endsWith('.make') && replacement === 'Gadgets/of' ? 'Gadgets/sized' : undefined),
  keep: {
    load: 'Fetch the gadget first.',
    importWhole: (key) => ({ text: `Hold the whole gadget, then ask it for ${key}.` }),
    test: 'Ask the gadget first.',
  },
};

const GIZMO_WRITTEN: Written = {
  sdk: GIZMO,
  key: {
    module: 'Gadgets',
    spin: 'Gadgets/spin',
    turn: 'Gadgets/turn',
    wheel: 'Gadgets/Wheel',
    wheelSpin: 'Gadgets/Wheel.spin',
    wheelSpinFast: 'Gadgets/Wheel.spin.fast',
    shared: 'world.frob',
    sharedTurn: 'world.frobNew',
    builtin: 'core.isList',
    maker: 'Gadgets/Wheel.make',
    from: 'Gadgets/of',
    sized: 'Gadgets/sized',
  },
  level: { stable: 'ready', experimental: 'beta', deprecated: 'old', legacy: 'aged' },
  version: String,
  from: (number, below) => `${String(number)}${below === undefined ? '' : `<${String(below)}`}`,
  tested: String,
};

/** What the facts hold of one name. Unsaid: stable since version 1, told of the name itself. */
interface Entry {
  readonly added?: number;
  readonly removed?: number | readonly number[];
  /** `none`: the fact states no level. */
  readonly level?: Level | 'none';
  /** The level is the one of the module's page. */
  readonly page?: true;
  readonly replacement?: Name;
  readonly gone?: true;
  /** No document of the target describes the name. */
  readonly undescribed?: true;
  readonly lowerBound?: true;
  readonly note?: string;
  readonly undated?: true;
  /** What the lines above the target say of the name, newest first, each with its number. Unsaid: no such line is held. */
  readonly later?: readonly (readonly [number, Level | 'none' | 'absent'])[];
}

interface Case {
  readonly name: string;
  readonly facts: Partial<Record<Name, Entry>>;
  /** The version since which the language has `builtin`. */
  readonly builtin?: number;
  /** The name the file uses. Unsaid: `spin`. */
  readonly uses?: Name;
  readonly guard?: 'presence' | 'unread' | { readonly from: number };
  /** The versions the file compares with, or a range of them with an end; null is one that cannot be read. */
  readonly compared?: readonly (number | { readonly from: number; readonly below: number } | null)[];
  /**
   * A declaration marks the name that is used as deprecated and names a replacement, which a declaration may mark too. The
   * mark then answers for `atlas/deprecated-api`.
   */
  readonly mark?: { readonly replacement: Name; readonly marked?: true };
  /** The members a whole import of the module takes. */
  readonly takes?: readonly Name[];
  /** The use is no static import, or it makes an instance, or its name may be a type. */
  readonly dynamic?: true;
  readonly constructs?: true;
  readonly typed?: true;
  /** Null: the project says nothing. Unsaid: version 3 on. */
  readonly target?: null | { readonly from: number; readonly below?: number };
  /** The lines the facts hold, need and reach. Unsaid: 3 to 6 are held and needed. */
  readonly ready?: readonly number[];
  readonly needed?: readonly number[];
  readonly reached?: readonly number[];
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
  { name: 'missing in a part', facts: { module: MODULE, spin: LATER }, says: ['break spin: whole', 'pass', 'pass'] },
  { name: 'missing with its module', facts: { module: LATER, spin: LATER }, says: ['break spin: load', 'pass', 'pass'] },
  { name: 'missing behind a presence test', facts: { module: MODULE, spin: LATER }, guard: 'presence', says: ['pass', 'pass', 'pass'] },
  { name: 'missing behind a test that cannot be read', facts: { module: MODULE, spin: LATER }, guard: 'unread', says: ['advice spin: whole', 'pass', 'pass'] },
  { name: 'missing behind a version test that keeps the older away', facts: { module: MODULE, spin: LATER }, guard: { from: 4 }, says: ['pass', 'pass', 'pass'] },
  { name: 'missing behind a version test that lets the older through', facts: { module: MODULE, spin: LATER }, guard: { from: 2 }, says: ['break spin: whole', 'pass', 'pass'] },
  {
    name: 'removed, with a replacement that may be used',
    facts: { module: MODULE, spin: { removed: 5, replacement: 'turn' }, turn: {} },
    says: ['break spin: use turn', 'pass', 'pass'],
  },
  {
    name: 'removed, with a replacement that may not be used',
    facts: { module: MODULE, spin: { removed: 5, replacement: 'turn' }, turn: LATER },
    says: ['break spin: whole', 'pass', 'pass'],
  },
  { name: 'gone, with nothing to use instead', facts: { module: MODULE, spin: { removed: 2, gone: true } }, says: ['break spin: gone [gone since 2]', 'pass', 'pass'] },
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
  { name: 'no facts', facts: {}, ready: [], says: ['pass', 'pass', 'pass'], unchecked: 'sdk_facts_missing' },
  {
    name: 'no target',
    facts: { module: MODULE, spin: { added: 4, level: 'deprecated', replacement: 'turn' }, turn: LATER },
    target: null,
    says: ['pass', 'pass', 'break spin: use turn'],
    unchecked: 'engines_range_missing',
  },
  // How a missing API is kept behind a test.
  { name: 'missing where nothing is imported by name', facts: { module: MODULE, spin: LATER }, dynamic: true, says: ['break spin: test', 'pass', 'pass'] },
  { name: 'missing with its module, not imported by name', facts: { module: LATER, spin: LATER }, dynamic: true, says: ['break spin: load', 'pass', 'pass'] },
  { name: 'a missing module', facts: { module: LATER }, uses: 'module', says: ['break module: load', 'pass', 'pass'] },
  { name: 'missing, of a module no fact knows', facts: { spin: LATER }, says: ['break spin: whole', 'pass', 'pass'] },
  { name: 'missing, of no module', facts: { shared: LATER }, uses: 'shared', dynamic: true, says: ['break shared (shared): test', 'pass', 'pass'] },
  // What a missing API is said to be.
  { name: 'held by something that is missing', facts: { module: MODULE, spin: { added: 4, lowerBound: true } }, says: ['break spin: whole [held]', 'pass', 'pass'] },
  {
    name: 'gone after the highest removal',
    facts: { module: MODULE, spin: { removed: [10, 5], gone: true } },
    says: ['break spin: gone [gone since 10]', 'pass', 'pass'],
  },
  {
    name: 'gone, with a replacement that may be used',
    facts: { module: MODULE, spin: { removed: 2, gone: true, replacement: 'turn' }, turn: {} },
    says: ['break spin: use turn [gone since 2]', 'pass', 'pass'],
  },
  { name: 'missing, and replaced but not removed', facts: { module: MODULE, spin: { added: 4, replacement: 'turn' }, turn: {} }, says: ['break spin: whole', 'pass', 'pass'] },
  { name: 'read on no day that can be told', facts: { module: MODULE, spin: { added: 4, undated: true } }, says: ['break spin: whole [undated]', 'pass', 'pass'] },
  // A version test.
  {
    name: 'behind a version test that the target does not reach',
    facts: { module: MODULE, spin: { added: 9 } },
    guard: { from: 7 },
    target: { from: 3, below: 6 },
    says: ['pass', 'pass', 'pass'],
  },
  // A compared version (D-61).
  { name: 'compared with a version that has it', facts: { module: MODULE, spin: LATER }, compared: [4], says: ['advice spin: whole', 'pass', 'pass'] },
  { name: 'compared with a version that lacks it', facts: { module: MODULE, spin: LATER }, compared: [2], says: ['break spin: whole', 'pass', 'pass'] },
  { name: 'compared with a version that cannot be read', facts: { module: MODULE, spin: LATER }, compared: [null], says: ['advice spin: whole', 'pass', 'pass'] },
  { name: 'compared with two versions, of which one has it', facts: { module: MODULE, spin: LATER }, compared: [2, 4], says: ['advice spin: whole', 'pass', 'pass'] },
  {
    name: 'compared with a version above the target that has it',
    facts: { module: MODULE, spin: { added: 9 } },
    compared: [9],
    target: { from: 3, below: 6 },
    ready: [3, 4, 5, 6, 7, 8, 9],
    needed: [3, 4, 5, 6, 7, 8, 9],
    says: ['advice spin: whole', 'pass', 'pass'],
  },
  {
    name: 'compared with a version above the target that lacks it',
    facts: { module: MODULE, spin: { added: 9 } },
    compared: [7],
    target: { from: 3, below: 6 },
    ready: [3, 4, 5, 6, 7, 8, 9],
    needed: [3, 4, 5, 6, 7, 8, 9],
    says: ['break spin: whole', 'pass', 'pass'],
  },
  { name: 'removed, compared with the removal', facts: { module: MODULE, spin: { removed: 5 } }, compared: [5], says: ['advice spin: whole', 'pass', 'pass'] },
  { name: 'removed, compared with a version before the removal', facts: { module: MODULE, spin: { removed: 5 } }, compared: [4], says: ['advice spin: whole', 'pass', 'pass'] },
  { name: 'removed, compared with the lowest version of the target', facts: { module: MODULE, spin: { removed: 5 } }, compared: [3], says: ['break spin: whole', 'pass', 'pass'] },
  { name: 'removed, compared with a version above the removal', facts: { module: MODULE, spin: { removed: 5 } }, compared: [6], says: ['break spin: whole', 'pass', 'pass'] },
  {
    name: 'removed before the whole target, compared with a version of it',
    facts: { module: MODULE, spin: { removed: 5 } },
    compared: [6],
    target: { from: 6 },
    says: ['break spin: whole', 'pass', 'pass'],
  },
  {
    name: 'compared with a range that starts below the target and has it from there on',
    facts: { module: MODULE, spin: { added: 3, removed: 7 } },
    compared: [{ from: 2, below: 4 }],
    says: ['advice spin: whole', 'pass', 'pass'],
  },
  {
    name: 'removed twice, the later first, compared with a version between the two',
    facts: { module: MODULE, spin: { removed: [10, 5] } },
    compared: [8],
    ready: [3, 4, 5, 6, 7, 8, 9, 10],
    needed: [3, 4, 5, 6, 7, 8, 9, 10],
    says: ['advice spin: whole', 'pass', 'pass'],
  },
  {
    name: 'removed twice, the earlier first, compared with a version between the two',
    facts: { module: MODULE, spin: { removed: [5, 10] } },
    compared: [8],
    ready: [3, 4, 5, 6, 7, 8, 9, 10],
    needed: [3, 4, 5, 6, 7, 8, 9, 10],
    says: ['advice spin: whole', 'pass', 'pass'],
  },
  // A built-in of the language as the replacement.
  {
    name: 'replaced by a built-in that the whole target has',
    facts: { module: MODULE, spin: { level: 'deprecated', replacement: 'builtin' } },
    builtin: 3,
    says: ['pass', 'pass', 'break spin: use builtin'],
  },
  {
    name: 'replaced by a built-in that a part of the target lacks',
    facts: { module: MODULE, spin: { level: 'deprecated', replacement: 'builtin' } },
    builtin: 4,
    says: ['pass', 'pass', 'advice spin: not deprecated'],
  },
  {
    name: 'replaced by a built-in, with no target',
    facts: { module: MODULE, spin: { level: 'deprecated', replacement: 'builtin' } },
    builtin: 9,
    target: null,
    says: ['pass', 'pass', 'break spin: use builtin'],
    unchecked: 'engines_range_missing',
  },
  {
    name: 'replaced by a name that nothing knows',
    facts: { module: MODULE, spin: { level: 'deprecated', replacement: 'builtin' } },
    says: ['pass', 'pass', 'advice spin: not deprecated'],
  },
  // What may be named as the approved way.
  {
    name: 'deprecated, and replaced by an experimental one',
    facts: { module: MODULE, spin: { level: 'deprecated', replacement: 'turn' }, turn: { level: 'experimental' } },
    says: ['pass', 'pass', 'advice spin: not deprecated'],
  },
  {
    name: 'deprecated, and replaced by a legacy one',
    facts: { module: MODULE, spin: { level: 'deprecated', replacement: 'turn' }, turn: { level: 'legacy' } },
    says: ['pass', 'pass', 'advice spin: not deprecated'],
  },
  {
    name: 'deprecated, and replaced by one that is gone',
    facts: { module: MODULE, spin: { level: 'deprecated', replacement: 'turn' }, turn: { removed: 2, gone: true } },
    says: ['pass', 'pass', 'advice spin: not deprecated'],
  },
  {
    name: 'deprecated, and replaced by one of no stated level',
    facts: { module: MODULE, spin: { level: 'deprecated', replacement: 'turn' }, turn: { level: 'none' } },
    says: ['pass', 'pass', 'break spin: use turn'],
  },
  {
    name: 'deprecated, and replaced by one that only its module describes',
    facts: { module: BETA_MODULE, spin: { level: 'deprecated', replacement: 'turn' }, turn: { undescribed: true } },
    says: ['pass', 'pass', 'advice spin: not deprecated'],
  },
  {
    name: 'a replacement, with a line of the target not held',
    facts: { module: MODULE, spin: { level: 'deprecated', replacement: 'turn' }, turn: {} },
    ready: [3],
    needed: [3, 4],
    says: ['pass', 'pass', 'advice spin: not deprecated'],
    unchecked: 'sdk_facts_missing',
  },
  {
    name: 'a replacement, with a needed line beyond the target not held',
    facts: { module: MODULE, spin: { level: 'deprecated', replacement: 'turn' }, turn: {} },
    ready: [3, 4],
    needed: [3, 4, 5],
    reached: [3, 4],
    says: ['pass', 'pass', 'break spin: use turn'],
    unchecked: 'sdk_facts_missing',
  },
  // Levels.
  { name: 'of no stated level', facts: { module: MODULE, spin: { level: 'none' } }, says: ['pass', 'pass', 'pass'] },
  {
    name: 'experimental, with a replacement that may be used',
    facts: { module: MODULE, spin: { level: 'experimental', replacement: 'turn' }, turn: {} },
    says: ['pass', 'break spin: use turn', 'pass'],
  },
  {
    name: 'experimental by the level of its module’s page',
    facts: { module: BETA_MODULE, spin: { level: 'experimental', page: true } },
    says: ['pass', 'break module: any stable [from module]', 'pass'],
  },
  {
    name: 'deprecated by the level of its module’s page',
    facts: { module: MODULE, spin: { level: 'deprecated', page: true } },
    says: ['pass', 'pass', 'advice module: not deprecated [from module]'],
  },
  {
    name: 'of no module, with the level of a page',
    facts: { shared: { level: 'experimental', page: true } },
    uses: 'shared',
    says: ['pass', 'break shared (shared): any stable', 'pass'],
  },
  { name: 'legacy, with no replacement', facts: { module: MODULE, spin: { level: 'legacy' } }, says: ['pass', 'pass', 'advice spin: newer'] },
  {
    name: 'deprecated, with a note',
    facts: { module: MODULE, spin: { level: 'deprecated', note: 'Read this first.' } },
    says: ['pass', 'pass', 'advice spin: not deprecated [note]'],
  },
  {
    name: 'deprecated, with a second way by size',
    facts: { module: MODULE, maker: { level: 'deprecated', replacement: 'from' }, from: {}, sized: {} },
    uses: 'maker',
    says: ['pass', 'pass', 'break maker: use from or sized'],
  },
  {
    name: 'deprecated, with a second way by size that may not be used',
    facts: { module: MODULE, maker: { level: 'deprecated', replacement: 'from' }, from: {}, sized: LATER },
    uses: 'maker',
    says: ['pass', 'pass', 'break maker: use from'],
  },
  // What the level of a module says of a member of it.
  {
    name: 'described by no document of an experimental module',
    facts: { module: BETA_MODULE, spin: { undescribed: true } },
    says: ['pass', 'break module: any stable', 'pass'],
  },
  {
    name: 'described by no document of a module that is not experimental',
    facts: { module: MODULE, spin: { undescribed: true } },
    says: ['pass', 'pass', 'pass'],
  },
  {
    name: 'below a member that no document describes',
    facts: { module: BETA_MODULE, wheel: {}, wheelSpin: { undescribed: true } },
    uses: 'wheelSpinFast',
    says: ['pass', 'break module: any stable', 'pass'],
  },
  {
    name: 'below a described member that is below an undescribed one',
    facts: { module: BETA_MODULE, wheel: { undescribed: true }, wheelSpin: {} },
    uses: 'wheelSpinFast',
    says: ['pass', 'pass', 'pass'],
  },
  { name: 'a name that may be a type', facts: { module: BETA_MODULE }, typed: true, says: ['pass', 'advice module: any stable', 'pass'] },
  { name: 'the making of an unknown name', facts: { module: BETA_MODULE }, constructs: true, says: ['pass', 'pass', 'pass'] },
  {
    name: 'the making of a name that no document describes',
    facts: { module: BETA_MODULE, spin: { undescribed: true } },
    constructs: true,
    says: ['pass', 'break module: any stable', 'pass'],
  },
  {
    name: 'no member is known and a line of the target is not held',
    facts: { module: BETA_MODULE },
    ready: [3],
    needed: [3, 4],
    says: ['pass', 'pass', 'pass'],
    unchecked: 'sdk_facts_missing',
  },
  { name: 'no member is known and no line is needed', facts: { module: BETA_MODULE }, ready: [], needed: [], says: ['pass', 'pass', 'pass'], unchecked: 'sdk_facts_missing' },
  {
    name: 'no document describes it, and there is no target',
    facts: { module: BETA_MODULE, spin: { undescribed: true } },
    target: null,
    says: ['pass', 'break module: any stable', 'pass'],
    unchecked: 'engines_range_missing',
  },
  {
    name: 'missing in an experimental module',
    facts: { module: BETA_MODULE, spin: LATER },
    says: ['break spin: whole', 'break module: any stable', 'pass'],
  },
  {
    name: 'missing in an experimental module behind a test that cannot be read',
    facts: { module: BETA_MODULE, spin: LATER },
    guard: 'unread',
    says: ['advice spin: whole', 'advice module: any stable', 'pass'],
  },
  {
    name: 'missing in an experimental module behind a presence test',
    facts: { module: BETA_MODULE, spin: LATER },
    guard: 'presence',
    says: ['pass', 'pass', 'pass'],
  },
  {
    name: 'removed from an experimental module for another',
    facts: { module: BETA_MODULE, spin: { removed: 5, replacement: 'turn' }, turn: {} },
    says: ['break spin: use turn', 'pass', 'pass'],
  },
  {
    name: 'missing in an experimental module, with a line of the target not held',
    facts: { module: BETA_MODULE, spin: LATER },
    ready: [3, 4],
    needed: [3, 4, 5],
    reached: [3, 4],
    says: ['break spin: whole', 'pass', 'pass'],
    unchecked: 'sdk_facts_missing',
  },
  {
    name: 'experimental, in an experimental module, and missing',
    facts: { module: BETA_MODULE, spin: { added: 4, level: 'experimental' } },
    says: ['break spin: whole', 'break spin: any stable + break module: any stable', 'pass'],
  },
  {
    name: 'experimental by its page, in an experimental module, and missing',
    facts: { module: BETA_MODULE, spin: { added: 4, level: 'experimental', page: true } },
    says: ['break spin: whole', 'break module: any stable [from module]', 'pass'],
  },
  {
    name: 'a whole import with an unknown member',
    facts: { module: BETA_MODULE, spin: {} },
    uses: 'module',
    takes: ['spin', 'turn'],
    says: ['pass', 'break module: any stable', 'pass'],
  },
  {
    name: 'behind a version test that has the module and not the member',
    facts: { module: LATER, spin: { added: 6 } },
    guard: { from: 4 },
    says: ['break spin: whole', 'pass', 'pass'],
  },
  {
    name: 'a name that no document describes, which may be a type',
    facts: { module: BETA_MODULE, spin: { undescribed: true } },
    typed: true,
    says: ['pass', 'break module: any stable', 'pass'],
  },
  {
    name: 'a whole import with a deprecated member',
    facts: { module: BETA_MODULE, spin: {}, turn: { level: 'deprecated' } },
    uses: 'module',
    takes: ['spin', 'turn'],
    says: ['pass', 'break module: any stable', 'pass'],
  },
  { name: 'a whole import that does not say what it takes', facts: { module: BETA_MODULE }, uses: 'module', says: ['pass', 'break module: any stable', 'pass'] },
  {
    name: 'deprecated, and replaced by one that no document describes in a module that is not experimental',
    facts: { module: MODULE, spin: { level: 'deprecated', replacement: 'turn' }, turn: { undescribed: true } },
    says: ['pass', 'pass', 'break spin: use turn'],
  },
  {
    name: 'deprecated, and replaced by one that is gone, with no target',
    facts: { module: MODULE, spin: { level: 'deprecated', replacement: 'turn' }, turn: { removed: 9, gone: true } },
    target: null,
    says: ['pass', 'pass', 'advice spin: not deprecated'],
    unchecked: 'engines_range_missing',
  },
  {
    name: 'compared with a version that has it until a removal the target does not reach',
    facts: { module: MODULE, spin: { added: 4, removed: 7 } },
    compared: [4],
    target: { from: 3, below: 6 },
    says: ['advice spin: whole', 'pass', 'pass'],
  },
  {
    name: 'removed, behind a version test that the target does not reach',
    facts: { module: MODULE, spin: { removed: 2 } },
    guard: { from: 7 },
    target: { from: 3, below: 6 },
    says: ['pass', 'pass', 'pass'],
  },
  {
    name: 'described by no document, with a needed line beyond the target not held',
    facts: { module: BETA_MODULE, spin: { undescribed: true } },
    ready: [3, 4],
    needed: [3, 4, 5],
    reached: [3, 4],
    says: ['pass', 'break module: any stable', 'pass'],
    unchecked: 'sdk_facts_missing',
  },
  {
    name: 'a whole import of stable members of an experimental module that is missing',
    facts: { module: { added: 4, level: 'experimental' }, spin: {} },
    uses: 'module',
    takes: ['spin'],
    says: ['break module: load', 'pass', 'pass'],
  },
  {
    name: 'compared with the newest line that the facts need',
    facts: { module: MODULE, spin: LATER },
    compared: [6],
    says: ['advice spin: whole', 'pass', 'pass'],
  },
  {
    name: 'compared with a number above the newest line, which is no version of the SDK',
    facts: { module: MODULE, spin: LATER },
    compared: [7],
    says: ['break spin: whole', 'pass', 'pass'],
  },
  // Experimental on the target and stable later (D-62).
  {
    name: 'experimental, and stable in every newer line',
    facts: { module: MODULE, spin: { level: 'experimental', later: [[8, 'stable'], [7, 'stable']] } },
    says: ['pass', 'advice spin: any stable [stable since 7]', 'pass'],
  },
  {
    name: 'experimental, and stable in the newest line but not in the one before',
    facts: { module: MODULE, spin: { level: 'experimental', later: [[8, 'stable'], [7, 'experimental']] } },
    says: ['pass', 'advice spin: any stable [stable since 8]', 'pass'],
  },
  {
    name: 'experimental, and experimental in the newest line too',
    facts: { module: MODULE, spin: { level: 'experimental', later: [[8, 'experimental'], [7, 'stable']] } },
    says: ['pass', 'break spin: any stable', 'pass'],
  },
  {
    name: 'experimental, and deprecated in the newest line',
    facts: { module: MODULE, spin: { level: 'experimental', later: [[8, 'deprecated'], [7, 'stable']] } },
    says: ['pass', 'break spin: any stable', 'pass'],
  },
  {
    name: 'experimental, and legacy in the newest line',
    facts: { module: MODULE, spin: { level: 'experimental', later: [[8, 'legacy']] } },
    says: ['pass', 'break spin: any stable', 'pass'],
  },
  {
    name: 'experimental, and the newest line has no entry of it',
    facts: { module: MODULE, spin: { level: 'experimental', later: [[8, 'absent'], [7, 'stable']] } },
    says: ['pass', 'break spin: any stable', 'pass'],
  },
  {
    name: 'experimental, stated stable in one line and with no level in the newer ones and between',
    facts: { module: MODULE, spin: { level: 'experimental', later: [[9, 'none'], [8, 'stable'], [7, 'none'], [6, 'stable'], [5, 'experimental']] } },
    says: ['pass', 'advice spin: any stable [stable since 6]', 'pass'],
  },
  {
    name: 'experimental, and no newer line states a level',
    facts: { module: MODULE, spin: { level: 'experimental', later: [[8, 'none'], [7, 'none']] } },
    says: ['pass', 'break spin: any stable', 'pass'],
  },
  {
    name: 'experimental, stated experimental and then with no level',
    facts: { module: MODULE, spin: { level: 'experimental', later: [[8, 'none'], [7, 'experimental'], [6, 'stable']] } },
    says: ['pass', 'break spin: any stable', 'pass'],
  },
  {
    name: 'experimental by the level of its module’s page, which is stable later',
    facts: { module: { level: 'experimental', later: [[8, 'stable']] }, spin: { level: 'experimental', page: true, later: [[8, 'stable']] } },
    says: ['pass', 'advice module: any stable [from module] [stable since 8]', 'pass'],
  },
  {
    name: 'described by no document of an experimental module, which is stable later',
    facts: { module: { level: 'experimental', later: [[8, 'stable']] } },
    says: ['pass', 'advice module: any stable [stable since 8]', 'pass'],
  },
  {
    name: 'described by no document of an experimental module, which is experimental later',
    facts: { module: { level: 'experimental', later: [[8, 'experimental']] } },
    says: ['pass', 'break module: any stable', 'pass'],
  },
  {
    name: 'described by a newer line alone, which calls it experimental, in a module that is stable later',
    facts: { module: { level: 'experimental', later: [[8, 'stable']] }, spin: { undescribed: true, later: [[8, 'experimental']] } },
    says: ['pass', 'break module: any stable', 'pass'],
  },
  {
    name: 'described by a newer line alone, which calls it stable',
    facts: { module: { level: 'experimental', later: [[8, 'experimental']] }, spin: { undescribed: true, later: [[8, 'stable']] } },
    says: ['pass', 'advice module: any stable [stable since 8]', 'pass'],
  },
  {
    name: 'missing in an experimental module that is stable later',
    facts: { module: { level: 'experimental', later: [[8, 'stable']] }, spin: LATER },
    says: ['break spin: whole', 'advice module: any stable [stable since 8]', 'pass'],
  },
  {
    name: 'experimental and stable later, in an experimental module that is not, and missing',
    facts: { module: { level: 'experimental', later: [[8, 'experimental']] }, spin: { added: 4, level: 'experimental', later: [[8, 'stable']] } },
    says: ['break spin: whole', 'advice spin: any stable [stable since 8] + break module: any stable', 'pass'],
  },
  {
    name: 'experimental, in an experimental module that alone is stable later, and missing',
    facts: { module: { level: 'experimental', later: [[8, 'stable']] }, spin: { added: 4, level: 'experimental', later: [[8, 'experimental']] } },
    says: ['break spin: whole', 'break spin: any stable + advice module: any stable [stable since 8]', 'pass'],
  },
  {
    name: 'deprecated, and replaced by one that is experimental in the newest line',
    facts: { module: MODULE, spin: { level: 'deprecated', replacement: 'turn' }, turn: { later: [[8, 'experimental']] } },
    says: ['pass', 'pass', 'advice spin: not deprecated'],
  },
  {
    name: 'deprecated, and replaced by one that is experimental on the target and stable later',
    facts: { module: MODULE, spin: { level: 'deprecated', replacement: 'turn' }, turn: { level: 'experimental', later: [[8, 'stable']] } },
    says: ['pass', 'pass', 'advice spin: not deprecated'],
  },
  // A replacement that the mark of a declaration names.
  { name: 'marked, with a replacement that nothing speaks against', facts: { module: MODULE }, mark: { replacement: 'turn' }, says: ['pass', 'pass', 'break spin: use turn'] },
  {
    name: 'marked, with a replacement that is marked too',
    facts: { module: MODULE },
    mark: { replacement: 'turn', marked: true },
    says: ['pass', 'pass', 'advice spin: not deprecated'],
  },
  {
    name: 'marked, with a replacement that the facts know, which answer before a mark',
    facts: { module: MODULE, turn: {} },
    mark: { replacement: 'turn', marked: true },
    says: ['pass', 'pass', 'break spin: use turn'],
  },
  {
    name: 'marked, with a replacement that the facts know as missing',
    facts: { module: MODULE, turn: LATER },
    mark: { replacement: 'turn' },
    says: ['pass', 'pass', 'advice spin: not deprecated'],
  },
];

const factsOf = (written: Written, { facts, builtin, mark, ready = [3, 4, 5, 6], needed = [3, 4, 5, 6], reached }: Case): FactsPort => {
  const apis = new Map(
    Object.entries(facts).map(([name, entry]) => {
      const { added = 1, removed = [], level = 'stable', replacement, gone, undescribed, note, later } = entry;
      const read = { source: 'https://docs.example.invalid/gears.json', read_at: '2026-12-24T08:00:00.000Z' };
      const api: ApiFacts = {
        added: [written.version(added)],
        removed: [removed].flat().map(written.version),
        stability: gone === true || level === 'none' ? null : written.level[level],
        stability_from: entry.page === true ? 'page' : 'own',
        note: note ?? null,
        replacement: replacement === undefined ? null : written.key[replacement],
        version: written.version(6),
        source: 'https://docs.example.invalid/gears.json',
        read_at: entry.undated === true ? 'unsaid' : '2026-12-24T08:00:00.000Z',
        lower_bound: entry.lowerBound === true,
        ...(gone === true ? { gone } : {}),
        ...(undescribed === true ? { undescribed } : {}),
        ...(later === undefined
          ? {}
          : {
              later: later.map(([line, said]) => ({
                ...read,
                stability: said === 'none' || said === 'absent' ? null : written.level[said],
                version: written.version(line),
                ...(said === 'absent' ? { absent: true as const } : {}),
              })),
            }),
      };
      return [written.key[name as Name], api] as const;
    }),
  );
  const marked = mark?.marked === true ? written.key[mark.replacement] : undefined;
  return {
    ready,
    needed,
    // Of a mark, only whether there is one is read here.
    types: { sdks: [], deprecated: (key) => (key === marked ? ({} as ApiFacts) : null) },
    ...(reached === undefined ? {} : { reached }),
    api: (key) => apis.get(key) ?? null,
    isNodeModule: () => false,
    isGlobal: () => false,
    builtinSince: (key) => (builtin !== undefined && key === written.key.builtin ? written.version(builtin) : null),
  };
};

const comparedAs =
  (written: Written) =>
  (one: NonNullable<Case['compared']>[number]): string | null =>
    one === null ? null : typeof one === 'number' ? written.tested(one) : written.from(one.from, one.below);

const useOf = (written: Written, { uses = 'spin', guard, compared, takes, dynamic, constructs, typed }: Case): ApiUse => ({
  key: written.key[uses],
  form: constructs === true ? 'construct' : takes === undefined ? 'member' : 'module_import',
  span: { startLine: 0, startColumn: 0, endLine: 0, endColumn: 1 },
  expression: null,
  in_error: false,
  static_import: dynamic !== true,
  guard: guard === undefined ? null : typeof guard === 'string' ? { kind: guard } : { kind: 'version', range: written.tested(guard.from) },
  loaded: written.key.module,
  within: [],
  ...(compared === undefined ? {} : { versions: compared.map(comparedAs(written)) }),
  ...(takes === undefined ? {} : { members: takes.map((name) => written.key[name]) }),
  ...(typed === true ? { maybe_type: true } : {}),
});

/** What the sentences of a finding add to what was found: which of the things that may be said of it they say. */
function said({ facts: [first, ...more] }: Found): string {
  const { statement, citation } = first as Found['facts'][number];
  const stable = more.map((fact) => /^From \S+ (\d+) on, /.exec(fact.statement)?.[1]).find((line) => line !== undefined);
  const since = /no longer has .* since (\d+)/.exec(statement)?.[1];
  const marks = [
    ...(statement.includes(' is held by ') ? ['held'] : []),
    ...(since === undefined ? [] : [`gone since ${since}`]),
    ...(statement.includes(' comes from ') ? ['from module'] : []),
    ...(more.some((fact) => fact.statement.startsWith('The note on it reads:')) ? ['note'] : []),
    ...(citation.read_at === undefined ? ['undated'] : []),
    ...(stable === undefined ? [] : [`stable since ${stable}`]),
  ];
  return marks.map((mark) => ` [${mark}]`).join('');
}

/** A finding in the words of a case: what it found, under which name, and where it sends an agent. */
function toldAs(written: Written, use: ApiUse, one: Found): string {
  const { found, key, shared, approved_way: { text }, also } = one;
  const { sdk, key: keys } = written;
  const words = policyWords(sdk.nouns);
  const names = Object.keys(keys) as Name[];
  const named = names.find((name) => keys[name] === key);
  const ways: readonly (readonly [string, string])[] = [
    [words.gone, 'gone'],
    [words.anyWay, 'any stable'],
    [words.notDeprecated, 'not deprecated'],
    [words.legacy, 'newer'],
    [sdk.keep.load, 'load'],
    [sdk.keep.importWhole(use.key).text, 'whole'],
    [sdk.keep.test, 'test'],
    ...names.map((name) => [fill(words.replacement, { replacement: keys[name] }), `use ${name}`] as const),
    ...names.flatMap((name) =>
      names.map((other) => [fill(words.bySize, { replacement: keys[name], sized: keys[other] }), `use ${name} or ${other}`] as const),
    ),
  ];
  const way = ways.find(([told]) => told === text)?.[1];
  return `${found} ${String(named)}${shared === true ? ' (shared)' : ''}: ${String(way)}${said(one)}${also === undefined ? '' : ` + ${toldAs(written, use, also)}`}`;
}

/** A mark on the name that is used, as the part for such marks hands it to the policy, under one spelling of a key. */
function byMark(written: Written, replacement: Name): Marks {
  const words = policyWords(written.sdk.nouns);
  const spin: Entry = { level: 'deprecated', replacement };
  const api = factsOf(written, { name: 'marked', facts: { spin }, says: ['', '', ''] }).api(written.key.spin) as ApiFacts;
  return {
    of: (use) => ({ key: use.key, subject: use.key, api }),
    stated: { deprecated: words.deprecatedFact, legacy: words.legacyFact },
    general: { deprecated: words.notDeprecated, legacy: words.legacy },
    usable: (key, facts, context) => usableMarked(written.sdk, [key], facts, context),
    instead: (_use, name) => fill(words.replacement, { replacement: name }),
    shared: () => false,
  };
}

/** What the three families of one SDK say of one case, and every sentence of a finding. */
function judged(written: Written, one: Case) {
  const facts = factsOf(written, one);
  const use = useOf(written, one);
  const context: Context = { engines: one.target === null ? null : written.from(one.target?.from ?? 3, one.target?.below) };
  const families = familiesOf(written.sdk);
  const marks = one.mark === undefined ? undefined : deprecation(written.sdk, byMark(written, one.mark.replacement));
  const decisions = families.map((family) => (family.id === marks?.id ? marks : family).decide(use, facts, context));
  return {
    says: decisions.map((found) => (found === 'pass' ? 'pass' : toldAs(written, use, found))),
    sentences: decisions.flatMap((found) => (found === 'pass' ? [] : [found.approved_way.text, ...found.facts.map((fact) => fact.statement)])),
    citations: decisions.flatMap((found) => (found === 'pass' ? [] : found.facts.map((fact) => fact.citation))),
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

test('where the target lacks an API, for a caller that only tells of it', () => {
  for (const written of [NODE_WRITTEN, GIZMO_WRITTEN]) {
    const { sdk, version } = written;
    const facts = factsOf(written, { name: 'told', facts: {}, says: ['', '', ''] });
    const api = { added: [version(4)], removed: [] };
    const from = (number: number): Context => ({ engines: written.from(number) });
    assert.deepEqual(inTarget(sdk, api, facts, from(4)), { lacking: [], whole: true });
    const older = sdk.over(api, written.from(3));
    assert.equal(older.state, 'absent');
    assert.deepEqual(inTarget(sdk, api, facts, from(3)), { lacking: older.state === 'absent' ? older.lacking : [], whole: false });
    assert.equal(inTarget(sdk, api, facts, { engines: null }), null);
    assert.equal(inTarget(sdk, api, { ...facts, ready: [3] }, from(4)), null);
  }
});

test('a finding cites the document its fact was read from, with the day where one can be told', () => {
  const source = 'https://docs.example.invalid/gears.json';
  for (const written of [NODE_WRITTEN, GIZMO_WRITTEN]) {
    const { citations } = judged(written, { name: 'cited', facts: { module: MODULE, spin: LATER }, says: ['', '', ''] });
    assert.deepEqual(citations, [{ source, url: source, read_at_version: written.version(6), read_at: '2026-12-24' }]);
  }
});

test('each sentence says what the facts hold of the name', () => {
  for (const written of [NODE_WRITTEN, GIZMO_WRITTEN]) {
    const { sdk, key, level, version } = written;
    const words = policyWords(sdk.nouns);
    const stated = (spin: Entry, facts: Case['facts'] = {}): readonly string[] => {
      const { sentences } = judged(written, { name: 'stated', facts: { module: MODULE, spin, ...facts }, says: ['', '', ''] });
      return sentences;
    };
    const lacking = (added: number, removed: readonly number[] = []): string => {
      const found = sdk.over({ added: [version(added)], removed: removed.map(version) }, written.from(3));
      assert.equal(found.state, 'absent');
      return found.state === 'absent' ? found.lacking.join(', ') : '';
    };
    const spin = key.spin;
    assert.ok(stated(LATER).includes(fill(words.missingFact, { api: spin, lacking: lacking(4) })));
    // Every part of the target that lacks it is said.
    assert.ok(stated({ added: 4, removed: 5 }).includes(fill(words.missingFact, { api: spin, lacking: lacking(4, [5]) })));
    assert.ok(lacking(4, [5]).includes(', '));
    assert.ok(stated({ added: 4, lowerBound: true }).includes(fill(words.heldFact, { api: spin, lacking: lacking(4) })));
    assert.ok(stated({ removed: 2, gone: true }).includes(fill(words.goneFact, { api: spin, since: version(2), lacking: lacking(1, [2]) })));
    assert.ok(
      stated({ level: 'experimental' }).includes(fill(words.experimentalFact, { subject: spin, stability: level.experimental, version: version(6) })),
    );
    assert.ok(stated({ level: 'deprecated' }).includes(fill(words.deprecatedFact, { subject: spin, version: version(6) })));
    assert.ok(stated({ level: 'legacy' }).includes(fill(words.legacyFact, { subject: spin, version: version(6) })));
    assert.ok(stated({ level: 'deprecated', note: 'Read this first.' }).includes(fill(words.noteFact, { note: 'Read this first.' })));
    const subject = fill(words.comesFrom, { api: spin, module: key.module });
    assert.ok(stated({ level: 'deprecated', page: true }).includes(fill(words.deprecatedFact, { subject, version: version(6) })));
  }
});

test('a finding that is advice for a stable later line says which, and cites that line’s page', () => {
  for (const written of [NODE_WRITTEN, GIZMO_WRITTEN]) {
    const { sdk, key, version } = written;
    const later: Entry['later'] = [[8, 'stable'], [7, 'stable'], [6, 'experimental']];
    const one: Case = { name: 'later', facts: { module: MODULE, spin: { level: 'experimental', later } }, says: ['', '', ''] };
    const { sentences, citations } = judged(written, one);
    assert.ok(sentences.includes(fill(policyWords(sdk.nouns).stableFact, { line: '7', subject: key.spin })), JSON.stringify(sentences));
    assert.deepEqual(
      citations.map(({ read_at_version }) => read_at_version),
      [version(6), version(7)],
    );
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

test('a finding about the level of a module’s page is shared as the name that is used is', () => {
  const sdk: Sdk = { ...GIZMO, shared: (key) => key === GIZMO_WRITTEN.key.spin };
  const one: Case = { name: 'shared', facts: { module: BETA_MODULE, spin: { level: 'experimental', page: true } }, says: ['', '', ''] };
  assert.deepEqual(judged({ ...GIZMO_WRITTEN, sdk }, one).says, ['pass', 'break module (shared): any stable [from module]', 'pass']);
});

test('each SDK’s families carry its platform', () => {
  assert.deepEqual(
    familiesOf(GIZMO).map(({ id, platforms }) => [id, platforms]),
    ['atlas/api-availability', 'atlas/experimental-api', 'atlas/deprecated-api'].map((id) => [id, ['gizmo']]),
  );
});
