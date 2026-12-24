/**
 * What the tests of a file read that is Node's or JavaScript's own: how the running version is read and tested, what
 * ends the program, and how a question or a test runner is written. The rules about tests are given this.
 */
import { minVersion, valid, validRange } from 'semver';

import type { Span } from '../../facts/index.ts';
import type { Target } from './bindings.ts';
import type { Expressions, Runtime } from './guards.ts';

/** `gte(process.versions.node, '1.2.3')`: the callee, the process, the literal. */
const SEMVER_TEST =
  /^([\w$]+(?:\s*\.\s*[\w$]+)?)\s*\(\s*((?:globalThis\.)?[\w$]+)\.versions\.node\s*,\s*(['"])([^'"\\\r\n]*)\3\s*,?\s*\)$/;
/** `Number(process.versions.node.split('.')[0]) >= 25`: the process and the major. */
const MAJOR_TEST =
  /^Number\s*\(\s*((?:globalThis\.)?[\w$]+)\.versions\.node\.split\(\s*(['"])\.\2\s*\)\s*\[\s*0\s*\]\s*\)\s*>=\s*(\d{1,3})$/;
/** The entries of `process.versions` that say which other runtime runs the code. */
const OTHER_VERSIONS: ReadonlySet<string> = new Set(['bun', 'deno', 'electron', 'chrome', 'nw']);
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
  const key = keyOf(target.specifier, [...target.members, ...members]);
  if (key === 'semver#gte') {
    const version = valid(literal);
    return version === null ? undefined : `>=${version}`;
  }
  return key === 'semver#satisfies' && literal.trim() !== '' ? (validRange(literal) ?? undefined) : undefined;
}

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
  newer: (range) => !range.startsWith('<'),
  versionWord: /^versions?$/,
  readsVersion({ text, span, name }, next, after, expressions) {
    const target = name ? expressions.resolve(text, span) : undefined;
    if (target) {
      const key = expressions.keyOf(target.specifier, target.members);
      if (key === `${PROCESS}#version` || key === `${PROCESS}#versions.node`) return true;
      if (key === `${PROCESS}#versions`) return !OTHER_VERSIONS.has(next ?? '');
    }
    const written = next === 'version' || (next === 'versions' && !OTHER_VERSIONS.has(after ?? ''));
    return written && isProcess(target, text, expressions);
  },
  exits: (key) => key === `${PROCESS}#exit`,
  skipsTest: /^this\.skip$/,
  asserts: (text, key) => ASSERTS.test(text) || ASSERT_KEY.test(key() ?? ''),
  truth: 'Boolean',
  functionClass: 'Function',
  hasMember: /^(Object\.hasOwn|Reflect\.has|Object\.prototype\.hasOwnProperty\.call)$/,
  runsIf: /(\.(skipIf|runIf)|(^|\.)(it|test|describe)(If|Unless))$/,
  runsIfChain: /\.(skipIf|runIf)\s*\(/,
  runnerCall: /^([\w$]+)(?:\s*\.\s*(?:each|only|skip|concurrent|sequential|serial|todo|failing)\b.*)?$/s,
  testCall: /\b(it|test|describe|suite)\b/,
};
