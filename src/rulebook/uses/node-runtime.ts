/**
 * What the tests of a file read that is Node's or JavaScript's own: how the running version is read and tested, what
 * ends the program, and how a question or a test runner is written. The rules about tests are given this.
 */
import { compare, minVersion, valid, validRange } from 'semver';

import type { Span } from '../../facts/index.ts';
import type { Target } from './bindings.ts';
import type { Expressions, Runtime } from './guards.ts';

/** `gte(process.versions.node, '1.2.3')`: the callee, the process, the literal. */
const SEMVER_TEST =
  /^([\w$]+(?:\s*\.\s*[\w$]+)?)\s*\(\s*((?:globalThis\.)?[\w$]+)\.versions\.node\s*,\s*(['"])([^'"\\\r\n]*)\3\s*,?\s*\)$/;
/** `Number(process.versions.node.split('.')[0]) >= 25`: the process and the major. */
const MAJOR_TEST =
  /^Number\s*\(\s*((?:globalThis\.)?[\w$]+)\.versions\.node\.split\(\s*(['"])\.\2\s*\)\s*\[\s*0\s*\]\s*\)\s*>=\s*(\d{1,3})$/;
/** `semver` as it is named by its package or by the file of one of its functions, `.js` or not. */
const semverKey = (key: string): string => key.replace(/^semver\/(?:functions|ranges)\/(\w+)(?:\.js)?$/, 'semver#$1');
const ASSERTS = /^(assert|invariant)(\.(ok|strict))?$/;
const ASSERT_KEY = /^node:assert(\/strict)?(#(ok|strict|strict\.ok))?$/;
const PROCESS = 'node:process';

/** Whether `target`, what the name `text` means, is the process of Node: a binding of it, or the global by its name. */
const isProcess = (target: Target | null | undefined, text: string, { keyOf }: Expressions): boolean =>
  target === undefined ? text === 'process' : target !== null && keyOf(target.specifier, target.members) === PROCESS;

/** The same of a process as a version test writes it. */
function writesProcess(text: string, at: Span, expressions: Expressions): boolean {
  if (text === 'globalThis.process') return expressions.resolve('globalThis', at) === undefined;
  return isProcess(expressions.resolve(text, at), text, expressions);
}

function versionsOf(text: string, at: Span, expressions: Expressions): string | undefined {
  const { resolve, keyOf } = expressions;
  const major = MAJOR_TEST.exec(text);
  if (major !== null) {
    const [, process_, , number] = major as unknown as [string, string, string, string];
    return resolve('Number', at) === undefined && writesProcess(process_, at, expressions) ? `>=${String(Number(number))}.0.0` : undefined;
  }
  const call = SEMVER_TEST.exec(text);
  if (call === null) return undefined;
  const [, callee, process_, , literal] = call as unknown as [string, string, string, string, string];
  const [root, ...members] = callee.split(/\s*\.\s*/) as [string, ...string[]];
  const target = resolve(root, at);
  if (target === undefined || target === null || !writesProcess(process_, at, expressions)) return undefined;
  const key = semverKey(keyOf(target.specifier, [...target.members, ...members]));
  if (key === 'semver#gte') {
    const version = valid(literal);
    return version === null ? undefined : `>=${version}`;
  }
  return key === 'semver#satisfies' && literal.trim() !== '' ? (validRange(literal) ?? undefined) : undefined;
}

/** A version as a range writes it: its operator, the major, and the places below it that are written. */
const WRITTEN = /(>=|<=|>|<|\^|~|=)?\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/g;
/** No Node line is near a higher major, so a higher number is no version of Node. */
const MAX_MAJOR = 99;
/** A place that is not written stands for the newest of it: a major alone names its whole line. */
const NEWEST = 999_999;

/**
 * What `text` names. A version that is compared for being equal names itself alone, and a range of `semver.satisfies`
 * without `<` or `>` the versions it lets through. Anything else names the newest version in it and every later one; with an open side the bound
 * is what is left: `> 21` and `<= 21` name 22, as `< 22` does. Null: it is a number that is no Node major, which names
 * nothing. Undefined: it cannot be read.
 */
function named(text: string, how?: string): string | null | undefined {
  const range = text.replace(/\.$/, '');
  const whole = validRange(range);
  if (whole === null) return /^\s*-?\d+(\.\d+)*\s*$/.test(range) ? null : undefined;
  if (how === 'satisfies' && !/[<>]/.test(range)) return whole;
  const versions: string[] = [];
  for (const [, written, ...places] of range.matchAll(WRITTEN)) {
    const parts = places.filter((place) => place !== undefined).map(Number);
    if (/^(>|<=)$/.test(written ?? how ?? '')) parts.push((parts.pop() as number) + 1);
    const [major = 0, minor = NEWEST, patch = NEWEST] = parts;
    if (major > MAX_MAJOR) return null;
    versions.push(`${String(major)}.${String(minor)}.${String(patch)}`);
  }
  const newest = versions.sort(compare).at(-1);
  if (newest === undefined) return undefined;
  return /^[!=]=/.test(how ?? '') ? newest : `>=${newest}`;
}

/** The version that a range starts at, with a place that stands for all of it read as its first. */
export const startOf = (range: string): string => (minVersion(range)?.version ?? '0.0.0').replaceAll(String(NEWEST), '0');

/** The versions that are both in `engines` and let through by a guard's `range`, or null. */
export function guardedRange(engines: string, range: string): string | null {
  const left = validRange(engines);
  const right = validRange(range);
  if (left === null || right === null) return null;
  const both = left
    .split('||')
    .flatMap((each) => right.split('||').map((other) => `${each} ${other}`))
    .filter((each) => minVersion(each) !== null);
  return both.length === 0 ? null : both.join('||');
}

export const NODE_RUNTIME: Runtime = {
  versionsOf,
  bothRanges: guardedRange,
  versionWord: /^versions?$/,
  // `nodeMajor`, `NODE_VERSION`, `minNodeVersion`: the value often comes from another file.
  versionName: /node_?(js_?)?(major|version)/i,
  readsVersion({ text, span, name }, member, below, expressions) {
    // Of `versions`, only `node` is the running version; the whole of it holds that one.
    const holdsNode = (entry: string | undefined): boolean => entry === undefined || entry === 'node';
    const target = name ? expressions.resolve(text, span) : undefined;
    if (target) {
      const key = expressions.keyOf(target.specifier, target.members);
      if (key === `${PROCESS}#version` || key === `${PROCESS}#versions.node`) return true;
      if (key === `${PROCESS}#versions`) return holdsNode(member);
    }
    const written = member === 'version' || (member === 'versions' && holdsNode(below));
    return written && isProcess(target, text, expressions);
  },
  converts: /(^(parseInt|parseFloat|Number|String|Number\.parseInt|Number\.parseFloat)|\.(split|slice|substring|substr|replace|replaceAll|trim|charAt|at|padStart|padEnd|map|join|concat|toString))$/,
  compares: (key) => /^semver#(gte?|lte?|eq|neq|cmp|compare|satisfies|gtr|ltr|outside)$/.test(semverKey(key)),
  reshapes: (key) => /^semver[#/]/.test(key),
  named,
  through: (text) => validRange(text.replace(/\.$/, '')) ?? undefined,
  newestFirst: (a, b) => compare(startOf(b), startOf(a)) || compare(minVersion(b)?.version ?? '0.0.0', minVersion(a)?.version ?? '0.0.0'),
  exits: (key) => key === `${PROCESS}#exit`,
  asserts: (text, key) => ASSERTS.test(text) || ASSERT_KEY.test(key() ?? ''),
  truth: 'Boolean',
  functionClass: 'Function',
  hasMember: /^(Object\.hasOwn|Reflect\.has|Object\.prototype\.hasOwnProperty\.call)$/,
  runsIf: /(\.(skipIf|runIf)|(^|\.)(it|test|describe)(If|Unless))$/,
};
