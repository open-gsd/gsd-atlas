/**
 * The availability guards Atlas can prove from the code (PROF-06, D-03). A guard is a test around a use, or an early exit
 * before it, that keeps a Node without the API away from it. Only the published forms count, and only where the test is
 * of the same API as the use, resolved through the same bindings. A guard excuses nothing but a missing API.
 *
 * A read that only asks whether a member is there, as `!ns.spin` does, is no use of it, wherever the answer goes.
 *
 * A condition or a `try` that could be about the API, but is none of those forms, is `unread`: it is advice, because
 * Atlas cannot tell. It could be about the API when it mentions the API's name, its module where that stands for itself,
 * or a version of the process, or a name declared from one of these. So is what such a test may protect without proof:
 * the code after a call that may end the program, a test that a test runner skips, and a function that is declared inside
 * or below the test, or above it in the block that the test leaves. So is a use that a question about the API can reach
 * where the file stops on the answer, after it or in another function.
 *
 * Every construct of the file is read once, and leaves behind the parts of the file it guards. A use is then looked up in
 * them by where it stands, so deep nesting is not walked again for each use. A proven part never reaches into a function
 * that is declared inside it: a declaration is hoisted and can be called from elsewhere.
 */
import { minVersion, valid, validRange } from 'semver';

import type { Span } from '../../facts/index.ts';
import type { ApiUse } from './analyse.ts';
import { innermost, intervalOf, nodeOf, position } from './bindings.ts';
import type { Interval, Target } from './bindings.ts';
import { placesBy } from './places.ts';
import type { Match } from './queries.ts';
import { ENTRY_WORK } from './work.ts';
import type { Spend } from './work.ts';

/** What protects a use from a Node that lacks its API. */
export type Guard = { readonly kind: 'presence' } | { readonly kind: 'version'; readonly range: string } | { readonly kind: 'unread' };

/** The published forms: the one list that the code, the messages and the documentation share. Names are invented. */
export const GUARD_FORMS: readonly { readonly id: string; readonly title: string; readonly example: string }[] = [
  { id: 'type_function', title: "A type test against 'function'", example: "if (typeof widgets.spin === 'function') widgets.spin();" },
  { id: 'type_defined', title: "A type test that it is not 'undefined'", example: "if (typeof widgets.spin !== 'undefined') widgets.spin();" },
  { id: 'in_test', title: 'A presence test with `in`', example: "if ('spin' in widgets) widgets.spin();" },
  { id: 'member_test', title: 'A test of the member itself', example: 'if (widgets.spin) widgets.spin();' },
  { id: 'and_chain', title: 'An `&&` chain with the test to the left', example: 'widgets.spin && widgets.spin();' },
  { id: 'conditional', title: 'A conditional expression', example: 'const done = widgets.spin ? widgets.spin() : undefined;' },
  { id: 'optional_call', title: 'An optional call', example: 'widgets.spin?.();' },
  { id: 'early_exit', title: 'An early exit, such as `return` or `process.exit()`, before the use in the same block', example: 'function run() {\n  if (!widgets.spin) return;\n  widgets.spin();\n}' },
  {
    id: 'version_gte',
    title: '`semver.gte` of the running Node version',
    example: "if (semver.gte(process.versions.node, '24.9.0')) widgets.spin();",
  },
  {
    id: 'version_satisfies',
    title: '`semver.satisfies` of the running Node version',
    example: "if (semver.satisfies(process.versions.node, '>=24.9.0')) widgets.spin();",
  },
  {
    id: 'version_major',
    title: 'A comparison of the major version number',
    example: "if (Number(process.versions.node.split('.')[0]) >= 25) widgets.spin();",
  },
];

/** A longer range than this, or one with more alternatives, is not combined any further. */
const MAX_COMBINED = 256;
const MAX_ALTERNATIVES = 16;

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

/** How the analyser reads an expression, so that a test and a use are resolved through the same bindings. */
export interface Expressions {
  /** The node inside the wrappers that leave its value what it was. */
  unwrap(node: string): string;
  /**
   * The key of what the expression at `node` names, or of `members` of it. `bare` is a global by its own name, which
   * cannot be read at all where it is missing. Undefined when it names no API.
   */
  apiOf(node: string, members?: readonly string[]): { readonly key: string; readonly bare: boolean } | undefined;
  /** What a name means at `at`, as `Bindings.resolve` says it. */
  resolve(name: string, at: Span): Target | null | undefined;
  /** Which declaration the name means at `at`: one value for each, and the name itself where the file declares none. */
  declarationOf(name: string, at: Span): unknown;
  /** The key of `members` of the module `specifier`. */
  keyOf(specifier: string, members: readonly string[]): string;
  /** The bound on the file's work. */
  readonly spend: Spend;
}

/** What the tests of one file guard. */
export interface Conditions {
  /** The API that is read, and nothing more, at a node: reading it to test it needs no guard. */
  readonly probes: ReadonlyMap<string, string>;
  /** Whether a part of the file guarded for `key` holds the place. */
  present(key: string, at: number): boolean;
  /** The versions that reach the place, or undefined where no version test guards it. */
  range(at: number): string | undefined;
  /** Whether a test or a `try` that could be about `key`, and cannot be read, stands around the use at `node`. */
  unread(node: string, key: string, at: number): boolean;
}

/** One side of a test, and whether the test says anything about it on the way taken. */
interface Leaf {
  readonly node: string;
  /** The value the leaf has on the way taken. */
  readonly holds: boolean;
  /** False where the test does not say: one side of `||`, say. */
  readonly sure: boolean;
}

/**
 * What a leaf proves when it has the value `when`. A `bare` global is one read by its own name, which proves nothing: the
 * test itself fails where the global is missing.
 */
type Fact = { readonly when: boolean } & ({ readonly key: string; readonly bare?: boolean } | { readonly range: string });

interface Part {
  readonly test?: string;
  readonly then?: string;
  readonly alternative?: string;
}

interface VersionRegion extends Interval {
  readonly own: string;
  /** With the ranges of the regions around it. */
  range: string;
}

/** A name, a property or a string, by where it starts. */
interface Token {
  readonly at: number;
  readonly span: Span;
  readonly text: string;
  readonly name: boolean;
}

/** The span a node is written as, read without making a list: it is read for every node of every test. */
const spanOfNode = (node: string): Span => {
  const first = node.indexOf(':');
  const second = node.indexOf(':', first + 1);
  const third = node.indexOf(':', second + 1);
  return {
    startLine: Number(node.slice(0, first)),
    startColumn: Number(node.slice(first + 1, second)),
    endLine: Number(node.slice(second + 1, third)),
    endColumn: Number(node.slice(third + 1)),
  };
};

const intervalOfNode = (node: string): Interval => intervalOf(spanOfNode(node));

const unquote = (text: string): string => (/^(['"]).*\1$/s.test(text) ? text.slice(1, -1) : text);

/** What the matches say about the tests of one file. */
function syntaxOfTests(matches: readonly Match[]) {
  const nots = new Map<string, string>();
  const typeofs = new Map<string, string>();
  /** The left side of every binary node. */
  const binaries = new Map<string, string>();
  /** The text of every binary node and call. */
  const texts = new Map<string, string>();
  const operatorTokens: (Interval & { readonly text: string })[] = [];
  /** The nodes that follow an operator or a `:`, by where they end. */
  const followers = new Map<number, string[]>();
  const ifs = new Map<string, Part>();
  /** The test of every conditional expression. */
  const ternaries = new Map<string, string>();
  /** The test of every loop and `switch`, which are read by what they mention only. */
  const loops = new Map<string, string>();
  const tries = new Map<string, string>();
  const catches: Interval[] = [];
  const elses: { readonly node: string; readonly body: string }[] = [];
  const exits = new Set<string>();
  /** Where the blocks end whose last statement leaves them. */
  const leaving = new Set<number>();
  const blocks: string[] = [];
  const holders: string[] = [];
  const barriers: Interval[] = [];
  /** Where a `?.` stands before a call. */
  const optionals: number[] = [];
  /** Names and members, by where they end: the one that starts first is the whole expression that ends there. */
  const endings = new Map<number, string>();
  const tokens: Token[] = [];
  /** What each member is taken of, and where the literal names that can end a member end. */
  const members: { readonly object: string; readonly end: number }[] = [];
  const named = new Set<number>();
  const identifiers = new Map<string, string>();
  /** The members that are written as an argument, or just inside parentheses. */
  const passed: string[] = [];
  /** The names a declarator's pattern declares, and what each is declared from. */
  const declarators: { readonly pattern: string; readonly value: string }[] = [];
  const declared: { readonly name: string; readonly span: Span; readonly from: Interval }[] = [];
  const leafNames: { readonly name: string; readonly span: Span; readonly at: number }[] = [];
  /** The values that only hold what is written in them: an object, a list or a template. */
  const bags = new Set<string>();
  /** Every call, by its node: what it calls and how that is written. */
  const invokes = new Map<string, { readonly callee: string; readonly text: string }>();
  /** The first argument of every call, by where the list of its arguments ends. */
  const arguments_ = new Map<number, string>();
  /** The calls that are statements. */
  const stops: { readonly node: string; readonly callee: string }[] = [];
  /** The `&&`, `||` and comparisons that are statements. */
  const chains: { readonly node: string; readonly binary: string }[] = [];
  /** What `||=` and `??=` statements give a value. */
  const fills: { readonly node: string; readonly target: string }[] = [];
  /** Where the block ends whose last statement is the node. */
  const lasts = new Map<string, number>();
  const throws: number[] = [];
  /** The values of the `skip` properties. */
  const skips: string[] = [];
  /** The functions that a declarator names. */
  const laters: Interval[] = [];
  const writes: string[] = [];
  /** What is given a value by assignment, and that value. */
  const kept: { readonly name: string; readonly value: string }[] = [];
  /** Every function and method. */
  const bodies: Interval[] = [];

  const ending = (span: Span): void => {
    const { start, end } = intervalOf(span);
    const known = endings.get(end);
    if (known === undefined || intervalOfNode(known).start > start) endings.set(end, nodeOf(span));
  };
  const token = (span: Span, text: string, name: boolean): void => void tokens.push({ at: intervalOf(span).start, span, text, name });
  const part = (node: string, found: Part): void => void ifs.set(node, { ...ifs.get(node), ...found });

  for (const match of matches) {
    for (const [name, capture] of match) {
      const node = nodeOf(capture.span);
      const other = (of: string): { readonly span: Span; readonly text: string } => match.get(of) as { span: Span; text: string };
      const of = (part_: string): string => nodeOf(other(part_).span);
      if (name === 'not.node') nots.set(node, of('not.argument'));
      else if (name === 'typeof.node') typeofs.set(node, of('typeof.argument'));
      else if (name === 'binary.node') {
        binaries.set(node, of('binary.left'));
        texts.set(node, capture.text);
      } else if (name === 'call.node') {
        texts.set(node, capture.text);
        invokes.set(node, { callee: of('call.callee'), text: other('call.callee').text });
      } else if (name === 'argument.node') passed.push(node);
      else if (name === 'logic.token') operatorTokens.push({ ...intervalOf(capture.span), text: capture.text });
      else if (name === 'after.token') {
        const { end } = intervalOf(capture.span);
        const list = followers.get(end) ?? [];
        followers.set(end, list);
        list.push(node);
      } else if (name === 'if.test') part(of('if.node'), { test: node });
      else if (name === 'if.then') part(of('if.node'), { then: node });
      else if (name === 'else.body') elses.push({ node: of('else.node'), body: node });
      else if (name === 'ternary.test') ternaries.set(of('ternary.node'), node);
      else if (name === 'argument.first') arguments_.set(intervalOfNode(of('argument.list')).end, node);
      else if (name === 'stop.node') stops.push({ node, callee: of('stop.callee') });
      else if (name === 'chain.statement') chains.push({ node, binary: of('chain.node') });
      else if (name === 'fill.node') fills.push({ node, target: of('fill.target') });
      else if (name === 'last.close') lasts.set(of('last.statement'), intervalOf(capture.span).end);
      else if (name === 'skip.value' || name === 'skip.short') skips.push(node);
      else if (name === 'later.node') laters.push(intervalOf(capture.span));
      else if (name === 'written.node') writes.push(node);
      else if (name === 'kept.name') kept.push({ name: node, value: of('kept.value') });
      else if (name === 'body.node') bodies.push(intervalOf(capture.span));
      else if (name === 'loop.test') loops.set(of('loop.node'), node);
      else if (name === 'try.body') tries.set(of('try.node'), node);
      else if (name === 'catch.node') catches.push(intervalOf(capture.span));
      else if (name === 'exit.node') {
        exits.add(node);
        if (capture.text.startsWith('throw')) throws.push(intervalOf(capture.span).start);
      }
      else if (name === 'exit.close') leaving.add(intervalOf(capture.span).end);
      else if (name === 'block.node') blocks.push(node);
      else if (name === 'holder.node') holders.push(node);
      else if (name === 'barrier.node') barriers.push(intervalOf(capture.span));
      else if (name === 'optional.chain') optionals.push(intervalOf(capture.span).start);
      else if (name === 'member.node') {
        ending(capture.span);
        members.push({ object: of('member.object'), end: intervalOf(capture.span).end });
      } else if (name === 'name.node') {
        ending(capture.span);
        token(capture.span, capture.text, true);
        identifiers.set(node, capture.text);
      } else if (name === 'property.name') {
        token(capture.span, capture.text, false);
        named.add(intervalOf(capture.span).end);
      } else if (name === 'index.close') named.add(intervalOf(capture.span).end);
      else if (name === 'string.node') token(capture.span, unquote(capture.text), false);
      else if (name === 'declarator.value') declarators.push({ pattern: of('declarator.name'), value: node });
      else if (name === 'declare.node') declared.push({ name: other('declare.name').text, span: other('declare.name').span, from: intervalOf(capture.span) });
      else if (name === 'leaf.name') leafNames.push({ name: capture.text, span: capture.span, at: intervalOf(capture.span).start });
      else if (name === 'bag.value') bags.add(node);
    }
  }
  operatorTokens.sort((a, b) => a.start - b.start);
  tokens.sort((a, b) => a.at - b.at);
  // Nested parts end at one place, so each list is searched and not walked.
  for (const parts of followers.values()) parts.sort((a, b) => intervalOfNode(a).start - intervalOfNode(b).start);
  leafNames.sort((a, b) => a.at - b.at);
  passed.sort((a, b) => intervalOfNode(a).start - intervalOfNode(b).start);
  writes.sort((a, b) => intervalOfNode(a).start - intervalOfNode(b).start);
  throws.sort((a, b) => a - b);
  /** What a member is taken of by name: by a member with a literal one, or by a pattern. */
  const reached = new Set(members.filter(({ end }) => named.has(end)).map(({ object }) => object));
  for (const { pattern, value } of declarators) if (!identifiers.has(pattern)) reached.add(value);
  return {
    nots, typeofs, binaries, texts, operatorTokens, followers, ifs, ternaries, loops, tries, catches, elses, exits, leaving,
    blocks, holders, barriers, optionals, endings, tokens, reached, identifiers, passed, declarators, declared, leafNames,
    invokes, arguments_, stops, chains, fills, lasts, throws, skips, laters, writes, bags, kept, bodies,
  }; // prettier-ignore
}

/** A name, and where it is written. */
interface Written {
  readonly name: string;
  readonly span: Span;
}

/** The names that stand in the pattern of a declarator. */
function namesIn({ identifiers, leafNames }: Tests, pattern: string): Written[] {
  const own = identifiers.get(pattern);
  if (own !== undefined) return [{ name: own, span: spanOfNode(pattern) }];
  const { start, end } = intervalOfNode(pattern);
  const names: Written[] = [];
  for (let at = firstFrom(leafNames.length, (i) => (leafNames[i] as { at: number }).at, start); names.length < MAX_MENTIONS; at += 1) {
    const leaf = leafNames[at];
    if (leaf === undefined || leaf.at >= end) break;
    names.push(leaf);
  }
  return names;
}

type Tests = ReturnType<typeof syntaxOfTests>;

/** The place of the first of `count` sorted numbers that is not below `at`. */
function firstFrom(count: number, value: (index: number) => number, at: number): number {
  let low = 0;
  let high = count;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (value(middle) < at) low = middle + 1;
    else high = middle;
  }
  return low;
}

interface Operator {
  readonly op: string;
  readonly left: string;
  readonly right: string;
}

/**
 * The last part of the node at `node`: what follows an operator or a `:` from `from` on and ends where the node ends.
 * A comment in between ends earlier, so it is never taken for the part.
 */
function lastPart({ followers }: Tests, node: string, from: number): string | undefined {
  const parts = followers.get(intervalOfNode(node).end) ?? [];
  return parts[firstFrom(parts.length, (index) => intervalOfNode(parts[index] as string).start, from)];
}

/** The operator and the right side of a binary node, when its operator is one of those that are captured. */
function operatorOf(tests: Tests, node: string, left: string): Operator | undefined {
  const { operatorTokens: found } = tests;
  const token = found[firstFrom(found.length, (index) => (found[index] as Interval).start, intervalOfNode(left).end)];
  if (token === undefined || token.start >= intervalOfNode(node).end) return undefined;
  // A token further in belongs to another node: its right side does not end where this one does.
  const right = lastPart(tests, node, token.end);
  return right === undefined ? undefined : { op: token.text, left, right };
}

const TYPE_TEST = /(===|!==|==|!=)\s*(['"])(function|undefined)\2$/;
/** The operators that join or negate nothing: the sides of the others are the sides of a test. */
const JOINING: ReadonlySet<string> = new Set(['&&', '||', '??', 'in']);
/** A comparison with nothing, which asks for presence in a form Atlas does not read. */
const NOTHING_TEST = /(===|!==|==|!=)\s*(undefined|null|void\s*\(?\s*0\s*\)?)$/;
/** The same comparison written the other way round. */
const REVERSED_NOTHING_TEST = /^(undefined|null|void\s*\(?\s*0\s*\)?)\s*(===|!==|==|!=)/;
/** A call that only writes a message, which never ends the program. */
const LOGS = /^(globalThis\.)?(console\.|process\.(std(out|err)\.write|emitWarning)$)/;
/** A call that ends the program where what it is given is false. */
const ASSERTS = /^(assert|invariant)(\.(ok|strict))?$/;
const ASSERT_KEY = /^node:assert(\/strict)?(#(ok|strict|strict\.ok))?$/;
/** A comparison that ends the program where it fails, which says something of a `typeof` alone. */
const EQUALS = /^assert(\.strict)?\.(equal|strictEqual)$/;
/** A call that asks whether to run a test, such as `it.skipIf` or a file's own `itIf`, and one that stands before others. */
const CONDITIONAL_RUN = /(\.(skipIf|runIf)|(^|\.)(it|test|describe)(If|Unless))$/;
const CONDITIONAL_CHAIN = /\.(skipIf|runIf)\s*\(/;
/** A name that is called as a test runner is: by itself, or through `each`, `only` and the like. */
const RUNNER_CALL = /^([\w$]+)(?:\s*\.\s*(?:each|only|skip|concurrent|sequential|serial|todo|failing)\b.*)?$/s;
/** A hook of a test runner, which runs for every test of its suite or file. */
const HOOK = /(^|\.)(before|beforeAll|beforeEach)$/;
/** A call of a test runner, whose options may skip it. */
const TEST_CALL = /\b(it|test|describe|suite)\b/;
const IN_TEST = /^(['"])([^'"\\]*)\1\s+in\b/;
/** `gte(process.versions.node, '1.2.3')`: the callee, the process, the literal. */
const SEMVER_TEST =
  /^([\w$]+(?:\s*\.\s*[\w$]+)?)\s*\(\s*((?:globalThis\.)?[\w$]+)\.versions\.node\s*,\s*(['"])([^'"\\\r\n]*)\3\s*,?\s*\)$/;
/** `Number(process.versions.node.split('.')[0]) >= 25`: the process and the major. */
const MAJOR_TEST =
  /^Number\s*\(\s*((?:globalThis\.)?[\w$]+)\.versions\.node\.split\(\s*(['"])\.\2\s*\)\s*\[\s*0\s*\]\s*\)\s*>=\s*(\d{1,3})$/;

/** The most names, properties and strings of one test that are looked at. A longer test is unreadable either way. */
const MAX_MENTIONS = 200;
/** The most words of one name that are matched, and the longest member path whose parents are looked up. */
const MAX_WORDS = 8;
const MAX_PARENTS = 8;

/** The words of a name: `isSpinSupported` is `is`, `spin`, `supported`. */
function wordsOf(name: string): string[] {
  const words = name.match(/\p{Lu}+(?!\p{Ll})|\p{Lu}?\p{Ll}+|\p{N}+/gu)?.map((word) => word.toLowerCase()) ?? [];
  return words.length === 0 ? [name] : words;
}

/** A name and every run of its words, so that `hasSpinAll` mentions `spin` and `spinAll`. */
function nameTopics(name: string): string[] {
  const words = wordsOf(name).slice(0, MAX_WORDS);
  return words.flatMap((_, from) => words.slice(from).map((_word, length) => `name:${words.slice(from, from + length + 1).join(' ')}`));
}

const VERSION = 'version';
/** The entries of `process.versions` that say which other runtime runs the code. */
const OTHER_VERSIONS: ReadonlySet<string> = new Set(['bun', 'deno', 'electron', 'chrome', 'nw']);
/** An order comparison, and which of its sides is the lower one where it holds. */
const ORDER = /(?<![=<>-])([<>])=?(?![<>=])/;
const parentTopic = (key: string): string => `key:${key}`;

/** The topics that a test or `try` must mention one of to be about `key`. */
function topicsOfKey(key: string): string[] {
  const hash = key.indexOf('#');
  const module = hash === -1 ? key : key.slice(0, hash);
  const name = hash === -1 ? (key.split(/[/:]/).at(-1) as string) : (key.slice(hash + 1).split('.').at(-1) as string);
  const topics = [VERSION, parentTopic(key), `name:${wordsOf(name).join(' ')}`];
  return module === 'global' ? topics : [...topics, `module:${module}`];
}

/** The parents of a member: `m#a.b` for `m#a.b.c`. */
function parentsOf(key: string): string[] {
  const hash = key.indexOf('#');
  if (hash === -1) return [];
  const path = key.slice(hash + 1).split('.');
  if (path.length > MAX_PARENTS) return [];
  return path.slice(1).map((_, length) => `${key.slice(0, hash)}#${path.slice(0, length + 1).join('.')}`);
}

/** What the tokens from one test or declaration mention, as topics. */
function mentionsOf(tests: Tests, expressions: Expressions) {
  const { tokens } = tests;
  /** What a declared name was declared from. */
  const derived = new Map<string, Set<string>>();
  /** What an answer that a property keeps is about, as `this.has = !!ns.spin` keeps one. */
  const properties = new Map<string, Set<string>>();
  function hold(into: Map<string, Set<string>>, name: string, topics: ReadonlySet<string>): void {
    let held = into.get(name);
    if (held === undefined) into.set(name, (held = new Set()));
    // Added to what the name already holds, and not copied with it: a name may be declared many times.
    expressions.spend(topics.size * ENTRY_WORK);
    for (const topic of topics) held.add(topic);
  }
  /** Say that what the node at `target` names, a name or a property, keeps an answer about `topics`. */
  function keep(target: string, topics: ReadonlySet<string>): void {
    const { end } = intervalOfNode(target);
    const last = tokens[firstFrom(tokens.length, (at) => (tokens[at] as Token).at, end) - 1];
    if (last !== undefined && last.at >= intervalOfNode(target).start) hold(last.name ? derived : properties, last.text, topics);
  }
  /** The topics of each text, split once: one name is read by every test around it. */
  const split = new Map<string, readonly string[]>();
  function topicsOfText(text: string): readonly string[] {
    let found = split.get(text);
    if (found === undefined) {
      found = nameTopics(text);
      split.set(text, found);
    }
    return found;
  }

  const isProcess = (target: Target | null | undefined, name: string): boolean =>
    target === undefined ? name === 'process' : target !== null && expressions.keyOf(target.specifier, target.members) === 'node:process';

  function mentions({ start, end }: Interval): Set<string> {
    const topics = new Set<string>();
    let index = firstFrom(tokens.length, (at) => (tokens[at] as Token).at, start);
    for (let seen = 0; seen < MAX_MENTIONS; seen += 1, index += 1) {
      const token = tokens[index];
      if (token === undefined || token.at >= end) break;
      for (const topic of topicsOfText(token.text)) topics.add(topic);
      const target = token.name ? expressions.resolve(token.text, token.span) : undefined;
      const next = tokens[index + 1]?.text;
      // `process.versions.bun` is the version of something else than Node.
      if ((next === 'version' || (next === 'versions' && !OTHER_VERSIONS.has(tokens[index + 2]?.text ?? ''))) && isProcess(target, token.text)) {
        topics.add(VERSION);
      }
      if (!token.name) {
        const answers = properties.get(token.text);
        if (answers === undefined) continue;
        expressions.spend(answers.size * ENTRY_WORK);
        for (const topic of answers) topics.add(topic);
        continue;
      }
      if (target !== undefined && target !== null) {
        // `ns.other()` is about `other`. The module is mentioned where it stands for itself: passed on, or `ns[name]`.
        if (target.members.length === 0 && !tests.reached.has(nodeOf(token.span))) topics.add(`module:${expressions.keyOf(target.specifier, [])}`);
        if (expressions.keyOf(target.specifier, target.members).startsWith('node:process#version')) topics.add(VERSION);
        // A name that is bound to a module or a member of one says that and nothing else: what its declaration holds
        // beside it, such as the other names of a pattern, is not about it.
        const member = target.members.at(-1);
        if (member !== undefined) for (const topic of topicsOfText(member)) topics.add(topic);
        continue;
      }
      const from = derived.get(token.text);
      if (from === undefined) continue;
      expressions.spend(from.size * ENTRY_WORK);
      for (const topic of from) topics.add(topic);
    }
    return topics;
  }

  /** Where a comparison or a call starts, which makes something of a version and does not only hold it. */
  const made = [...tests.binaries.keys(), ...tests.invokes.keys()].map((node) => intervalOfNode(node).start).sort((a, b) => a - b);
  function onlyHolds(value: string): boolean {
    if (!tests.bags.has(value)) return false;
    const { start, end } = intervalOfNode(value);
    const found = made[firstFrom(made.length, (index) => made[index] as number, start)];
    return found === undefined || found >= end;
  }

  // In file order, so that a name declared from an earlier one carries what that one was declared from.
  const sources: { readonly names: readonly string[]; readonly from: Interval; readonly holding: boolean }[] = tests.declared.map(
    ({ name, from }) => ({ names: [name], from, holding: false }),
  );
  // The pattern counts too: in `{ spin: turn }` the value alone does not say `spin`.
  for (const { pattern, value } of tests.declarators) {
    const from = { start: intervalOfNode(pattern).start, end: intervalOfNode(value).end };
    sources.push({ names: namesIn(tests, pattern).map(({ name }) => name), from, holding: onlyHolds(value) });
  }
  sources.sort((a, b) => a.from.start - b.from.start);
  for (const { names, from, holding } of sources) {
    if (names.length === 0) continue;
    const topics = mentions(from);
    // A version that an object or a string only holds, as in `{ ua: process.version }`, is no version test.
    if (holding) topics.delete(VERSION);
    for (const name of names) hold(derived, name, topics);
  }
  return { mentions, keep };
}

export function conditionsOf(matches: readonly Match[], expressions: Expressions): Conditions {
  const tests = syntaxOfTests(matches);
  const { unwrap, apiOf, resolve, keyOf } = expressions;
  /** What an API is read at, and nothing more, to test it. */
  const probes = new Map<string, string>();
  /** What an API is read at in a test that Atlas does not read, such as the left of `||`. */
  const fallbacks = new Map<string, string>();
  const presence = placesBy(expressions.spend);
  const versions: VersionRegion[] = [];
  /** What a test that is not proven may protect, by what it mentions. */
  const unread = placesBy(expressions.spend);
  /** What a test may protect in a function that stands above it and is called after it. */
  const later = placesBy(expressions.spend);
  /** The bodies of the `try` statements that catch. */
  const tried: Interval[] = [];
  const { mentions, keep } = mentionsOf(tests, expressions);

  const operators = new Map<string, Operator>();
  const comparisons = new Map<string, Operator>();
  for (const [node, left] of tests.binaries) {
    const found = operatorOf(tests, node, left);
    if (found !== undefined) (JOINING.has(found.op) ? operators : comparisons).set(node, found);
  }

  /** Say that the expression at `node` is read to be tested. `typed`: by `typeof`, which may read what is not there. */
  function probe(node: string, typed: boolean, into: Map<string, string> = probes): void {
    const at = unwrap(node);
    const api = apiOf(at);
    if (api !== undefined && (typed || !api.bare)) into.set(at, api.key);
  }
  for (const argument of tests.typeofs.values()) probe(argument, true);

  /** Which declaration a name means where it is written, so that two names of one spelling are told apart. */
  const declarationOf = (name: string, span: Span): unknown => expressions.declarationOf(name, span);
  /** The declaration that the node names, where it is a name. */
  function named(node: string): unknown {
    const name = tests.identifiers.get(node);
    return name === undefined ? undefined : declarationOf(name, spanOfNode(node));
  }

  /** The names that are read only to be asked about, anywhere in the file. */
  const askedNames = new Set<unknown>();
  function noteAsked(node: string): void {
    const found = named(unwrap(node));
    if (found !== undefined) askedNames.add(found);
  }
  /**
   * Say that the expression at `node` is read only to ask whether it is there. Only a member or a global can be asked for:
   * a module that is missing fails where it is loaded.
   */
  function ask(node: string | undefined): void {
    if (node === undefined) return;
    const at = unwrap(node);
    noteAsked(at);
    const api = apiOf(at);
    if (api !== undefined && !api.bare && api.key.includes('#')) probes.set(at, api.key);
  }
  for (const argument of tests.typeofs.values()) noteAsked(argument);
  for (const argument of tests.nots.values()) ask(argument);
  for (const [node, { op, left, right }] of comparisons) {
    const text = tests.texts.get(node) ?? '';
    if (NOTHING_TEST.test(text)) ask(left);
    else if (REVERSED_NOTHING_TEST.test(text)) ask(right);
    else if (op === 'instanceof' && tests.identifiers.get(unwrap(right)) === 'Function' && resolve('Function', spanOfNode(right)) === undefined) ask(left);
  }

  /** The call whose callee a node is. */
  const callOf = new Map([...tests.invokes].map(([node, { callee }]) => [callee, node]));
  /** The first argument of the call at `node`. */
  const argumentOf = (node: string): string | undefined => tests.arguments_.get(intervalOfNode(node).end);
  /** Whether the call of `callee`, written as `text`, ends the program where what it is given is false. */
  const asserts = (callee: string, text: string): boolean => ASSERTS.test(text) || ASSERT_KEY.test(apiOf(unwrap(callee))?.key ?? '');
  for (const [node, { callee, text }] of tests.invokes) {
    const argument = argumentOf(node);
    if (argument === undefined) continue;
    const truth = text === 'Boolean' && resolve('Boolean', spanOfNode(callee)) === undefined;
    if (truth || CONDITIONAL_RUN.test(text) || asserts(callee, text)) ask(argument);
  }

  /** The sides of a test on the way where it has the value `holds`. */
  function leavesOf(node: string, holds: boolean): Leaf[] {
    const leaves: Leaf[] = [];
    const open: Leaf[] = [{ node, holds, sure: true }];
    for (let next = open.pop(); next !== undefined; next = open.pop()) {
      const at = unwrap(next.node);
      const negated = tests.nots.get(at);
      const operator = operators.get(at);
      if (negated !== undefined) open.push({ node: negated, holds: !next.holds, sure: next.sure });
      else if (operator !== undefined && operator.op !== 'in') {
        // `a && b` says both are true when it is, `a || b` says both are false when it is not.
        const sure = next.sure && ((operator.op === '&&' && next.holds) || (operator.op === '||' && !next.holds));
        open.push({ node: operator.right, holds: next.holds, sure }, { node: operator.left, holds: next.holds, sure });
      } else leaves.push({ ...next, node: at });
    }
    return leaves;
  }

  /** Whether the name at the root of `text` is the process of Node, as a version test writes it. */
  function isProcess(text: string, at: Span): boolean {
    if (text === 'globalThis.process') return resolve('globalThis', at) === undefined;
    const target = resolve(text, at);
    return target === undefined ? text === 'process' : target !== null && keyOf(target.specifier, target.members) === 'node:process';
  }

  /** The versions a leaf lets through when it is true, when it is one of the version forms. */
  function versionsOf(leaf: string): string | undefined {
    const text = tests.texts.get(leaf) ?? '';
    const at = spanOfNode(leaf);
    const major = MAJOR_TEST.exec(text);
    if (major !== null) {
      const [, process_, , number] = major as unknown as [string, string, string, string];
      return resolve('Number', at) === undefined && isProcess(process_, at) ? `>=${String(Number(number))}.0.0` : undefined;
    }
    const call = SEMVER_TEST.exec(text);
    if (call === null) return undefined;
    const [, callee, process_, , literal] = call as unknown as [string, string, string, string, string];
    const [root, ...members] = callee.split(/\s*\.\s*/) as [string, ...string[]];
    const target = resolve(root, at);
    if (target === undefined || target === null || !isProcess(process_, at)) return undefined;
    const key = keyOf(target.specifier, [...target.members, ...members]);
    if (key === 'semver#gte') {
      const version = valid(literal);
      return version === null ? undefined : `>=${version}`;
    }
    return key === 'semver#satisfies' && literal.trim() !== '' ? (validRange(literal) ?? undefined) : undefined;
  }

  /** What a leaf proves, when it is a test Atlas reads. */
  function factOf(leaf: string): Fact | undefined {
    const range = versionsOf(leaf);
    if (range !== undefined) return { when: true, range };
    const operator = operators.get(leaf);
    if (operator?.op === 'in') {
      const member = IN_TEST.exec(tests.texts.get(leaf) ?? '')?.[2];
      const api = member === undefined ? undefined : apiOf(unwrap(operator.right), [member]);
      return api === undefined ? undefined : { key: api.key, when: true };
    }
    const left = tests.binaries.get(leaf);
    if (left !== undefined) {
      const argument = tests.typeofs.get(unwrap(left));
      const compared = TYPE_TEST.exec(tests.texts.get(leaf) ?? '');
      if (argument === undefined || compared === null) return undefined;
      const api = apiOf(unwrap(argument));
      const when = (compared[3] === 'function') === (compared[1] as string).startsWith('=');
      return api === undefined ? undefined : { key: api.key, when };
    }
    const api = apiOf(leaf);
    return api === undefined ? undefined : { key: api.key, when: true, bare: api.bare };
  }

  /** The names whose presence some test is about. */
  const testedNames = new Set<unknown>();
  /** Note the reads and names that a leaf tests in a form that is not read by where it stands. */
  function noteTested(leaf: string): void {
    /** The members inside the leaf that stand as an argument or on the right of a comparison are read for the test. */
    const probePassed = (): void => {
      const { passed } = tests;
      const { start, end } = intervalOfNode(leaf);
      let index = firstFrom(passed.length, (at) => intervalOfNode(passed[at] as string).start, start);
      for (let seen = 0; seen < MAX_MENTIONS; seen += 1, index += 1) {
        const argument = passed[index];
        if (argument === undefined || intervalOfNode(argument).start >= end) break;
        probe(argument, false, fallbacks);
      }
    };

    let operand: string | undefined = leaf;
    const left = tests.binaries.get(leaf);
    if (left !== undefined) {
      const text = tests.texts.get(leaf) ?? '';
      operand = TYPE_TEST.test(text) ? tests.typeofs.get(unwrap(left)) : undefined;
      if (NOTHING_TEST.test(text)) operand = left;
    } else if (tests.invokes.has(leaf)) probePassed();
    const found = operand === undefined ? undefined : named(unwrap(operand));
    if (found !== undefined) testedNames.add(found);
  }

  const declaredNames = new Set(tests.declarators.flatMap(({ pattern }) => namesIn(tests, pattern).map(({ name, span }) => declarationOf(name, span))));
  const mentioned = new Map<string, ReadonlySet<string>>();
  function mentionedIn(node: string): ReadonlySet<string> {
    let topics = mentioned.get(node);
    if (topics === undefined) {
      topics = mentions(intervalOfNode(node));
      expressions.spend(topics.size * ENTRY_WORK);
      mentioned.set(node, topics);
    }
    return topics;
  }
  /** A test of `region` that Atlas does not read: it may be about whatever it mentions. */
  function unreadTest(node: string, region: Interval, into = unread): void {
    into.touch(node, () => mentionedIn(node), region);
  }

  /**
   * The value that an order comparison with a Node version has on an older Node, or undefined where the leaf is none:
   * `major < 22` is true there and `major >= 22` false.
   */
  function onOlder(leaf: string): boolean | undefined {
    if (versionsOf(leaf) !== undefined) return false;
    const left = tests.binaries.get(leaf);
    const order = left === undefined ? null : ORDER.exec(tests.texts.get(leaf) ?? '');
    if (left === undefined || order === null || !mentionedIn(leaf).has(VERSION)) return undefined;
    return (order[1] === '<') === mentionedIn(left).has(VERSION);
  }

  /**
   * Whether the branch that runs where `test` does not have the value `holds` may be there for an API that is missing. A
   * comparison with a Node version says so where it has that value on an older Node. Another test says so where it is
   * negated there, is a flag or a call, or compares a type or nothing, or a version for equality. A branch that runs where
   * something is there, as in `if (options.spin) usage();`, protects nothing after it.
   */
  function mayLack(test: string, holds: boolean): boolean {
    return leavesOf(test, holds).some((leaf) => {
      const older = onOlder(leaf.node);
      // The branch runs where the leaf has the other value than on the way that is taken here.
      if (older !== undefined) return older !== leaf.holds;
      if (leaf.holds || tests.invokes.has(leaf.node)) return true;
      // A name that the file declares may be a flag; one that it does not declare, such as a parameter, says nothing here.
      if (tests.identifiers.has(leaf.node)) return declaredNames.has(named(leaf.node));
      if (!tests.binaries.has(leaf.node)) return false;
      const text = tests.texts.get(leaf.node) ?? '';
      return TYPE_TEST.test(text) || NOTHING_TEST.test(text) || REVERSED_NOTHING_TEST.test(text) || mentionedIn(leaf.node).has(VERSION);
    });
  }

  /** What one test says on one way, whatever the number of places that it guards. */
  interface Reading {
    /** What it may protect without proof. */
    readonly about: ReadonlySet<string>;
    /** The members and globals it proves to be there, and the ranges it proves. */
    readonly present: ReadonlySet<string>;
    readonly ranges: ReadonlySet<string>;
  }
  const readings = new Map<string, Reading>();

  function read(test: string, holds: boolean, proving: boolean): Reading {
    const about = new Set<string>();
    const present = new Set<string>();
    const ranges = new Set<string>();
    const note = (topic: string): void => {
      if (about.has(topic)) return;
      expressions.spend(ENTRY_WORK);
      about.add(topic);
    };
    for (const leaf of leavesOf(test, holds)) {
      probe(leaf.node, false, proving ? probes : fallbacks);
      noteTested(leaf.node);
      const fact = factOf(leaf.node);
      // A test of a global or of a member of Node's is read. Any other name may be a flag that says anything, and a test
      // of a module itself says nothing about its members.
      const known = fact !== undefined && ('range' in fact || /^(node:[^#]*#|global#)/.test(fact.key));
      if (!known) for (const topic of mentionedIn(leaf.node)) note(topic);
      if (fact === undefined || !leaf.sure || fact.when !== leaf.holds) continue;
      if ('range' in fact) {
        if (proving) ranges.add(fact.range);
        else note(VERSION);
      } else if (fact.key.includes('#') && fact.bare !== true) {
        // A module that is missing fails where it is loaded, so only a member or a global can be tested for.
        if (proving) present.add(fact.key);
        else note(parentTopic(fact.key));
      }
    }
    return { about, present, ranges };
  }

  function readingOf(test: string, holds: boolean, proving: boolean): Reading {
    const id = `${test}|${String(holds)}|${String(proving)}`;
    let reading = readings.get(id);
    if (reading === undefined) {
      reading = read(test, holds, proving);
      readings.set(id, reading);
    }
    return reading;
  }

  /** What the tests of a check may protect where it is called: none of them proves anything there. */
  function aboutAll(found: readonly { readonly test: string; readonly holds: boolean }[]): ReadonlySet<string> {
    const about = new Set<string>();
    for (const { test, holds } of found) {
      const reading = readingOf(test, holds, false);
      expressions.spend(reading.about.size * ENTRY_WORK);
      for (const topic of reading.about) about.add(topic);
    }
    return about;
  }

  /**
   * Read a test that guards `region` where it has the value `holds`. With `proving` false it is one that guards nothing
   * there, such as the left of `||`, so what it would prove is unread instead, and is noted in `into`.
   */
  function guard(test: string, holds: boolean, region: Interval, proving = true, into = unread): void {
    const id = `${test}|${String(holds)}|${String(proving)}`;
    const { about, present, ranges } = readingOf(test, holds, proving);
    if (about.size > 0) into.touch(id, () => about, region);
    if (present.size > 0) presence.touch(id, () => present, region);
    for (const range of ranges) {
      expressions.spend(ENTRY_WORK);
      versions.push({ ...region, own: range, range });
    }
  }

  /** The member or global that a leaf asks for, where the way on which it has its value is the one where it is missing. */
  function lackedKey({ node, holds }: Leaf): string | undefined {
    const fact = factOf(node);
    if (fact !== undefined) return !('range' in fact) && fact.when !== holds ? fact.key : undefined;
    const left = tests.binaries.get(node);
    const text = tests.texts.get(node) ?? '';
    const compared = NOTHING_TEST.exec(text)?.[1];
    const reversed = REVERSED_NOTHING_TEST.exec(text)?.[2];
    const other = compared !== undefined ? left : reversed !== undefined ? comparisons.get(node)?.right : undefined;
    // `ns.spin === undefined` is true where it is missing, `ns.spin !== undefined` false.
    return other === undefined || (compared ?? (reversed as string)).startsWith('=') !== holds ? undefined : apiOf(unwrap(other))?.key;
  }
  /** What a test asks for that is missing on the way where it has the value `holds`. */
  const lackedBy = (test: string, holds: boolean): string[] =>
    leavesOf(test, holds).flatMap((leaf) => {
      const key = lackedKey(leaf);
      return key === undefined || !key.includes('#') ? [] : [key];
    });

  // An answer that is kept by assignment, and not by a declaration, says what it is about to the tests of it.
  const asked = [...probes].map(([node, key]) => ({ at: intervalOfNode(node).start, key })).sort((a, b) => a.at - b.at);
  for (const { name, value } of tests.kept) {
    const topics = new Set<string>();
    for (const leaf of leavesOf(value, true)) {
      const fact = factOf(leaf.node);
      if (fact !== undefined && 'key' in fact && fact.key.includes('#')) topics.add(parentTopic(fact.key));
    }
    const { start, end } = intervalOfNode(value);
    let index = firstFrom(asked.length, (at) => (asked[at] as { at: number }).at, start);
    for (let seen = 0; seen < MAX_MENTIONS && (asked[index]?.at ?? end) < end; seen += 1, index += 1) {
      topics.add(parentTopic((asked[index] as { key: string }).key));
    }
    if (tests.binaries.has(unwrap(value)) && mentionedIn(unwrap(value)).has(VERSION)) topics.add(VERSION);
    if (topics.size > 0) keep(name, topics);
  }

  // `a && b && c`: each side but the last guards everything to its right. A chain is read whole, once. The sides of a
  // `||` or `??` chain are read the same way, and guard nothing.
  const chained = new Set<string>();
  const outermost = [...operators.keys()].map((node) => ({ node, ...intervalOfNode(node) })).sort((a, b) => a.start - b.start || b.end - a.end);
  for (const { node, end } of outermost) {
    const op = operators.get(node)?.op;
    if (chained.has(node) || op === undefined || op === 'in') continue;
    const sides: string[] = [];
    const open = [node];
    for (let next = open.pop(); next !== undefined; next = open.pop()) {
      const at = unwrap(next);
      const operator = operators.get(at);
      if (operator?.op === op) {
        chained.add(at);
        open.push(operator.right, operator.left);
      } else sides.push(at);
    }
    sides.pop();
    for (const side of sides) guard(side, op !== '||', { start: intervalOfNode(side).end, end }, op === '&&');
  }

  // Between the test and the alternative stands the consequence.
  for (const [node, test] of tests.ternaries) {
    const alternative = lastPart(tests, node, intervalOfNode(test).end);
    if (alternative === undefined) continue;
    guard(test, true, { start: intervalOfNode(test).end, end: intervalOfNode(alternative).start });
    guard(test, false, intervalOfNode(alternative));
  }

  for (const [node, test] of tests.loops) {
    const region = { start: intervalOfNode(test).end, end: intervalOfNode(node).end };
    for (const leaf of leavesOf(test, true)) probe(leaf.node, false, fallbacks);
    unreadTest(test, region);
  }

  // A `try` protects its body from what is missing only where something catches.
  const tryAt = innermost([...tests.tries.keys()].map((node) => ({ node, ...intervalOfNode(node) })));
  for (const { start } of tests.catches) {
    const owner = tryAt(start);
    if (owner !== undefined) tried.push(intervalOfNode(tests.tries.get(owner.node) as string));
  }

  // An `else` belongs to the closest `if` around it. Its body ends where it ends; a comment in it does not.
  const ifAt = innermost([...tests.ifs.keys()].map((node) => ({ node, ...intervalOfNode(node) })));
  for (const { node, body } of tests.elses) {
    const owner = ifAt(intervalOfNode(node).start);
    if (owner !== undefined && intervalOfNode(body).end === intervalOfNode(node).end) {
      tests.ifs.set(owner.node, { ...tests.ifs.get(owner.node), alternative: body });
    }
  }

  // What holds each `if`: a block, or a statement in between, as in `if (a) if (b) return;`.
  const parents = new Map<string, Interval & { readonly block: boolean }>();
  const holding = [...tests.holders, ...tests.ifs.keys(), ...tests.elses.map((each) => each.node)];
  innermost(
    [
      ...tests.blocks.map((node) => ({ node, block: true, ...intervalOfNode(node) })),
      ...holding.map((node) => ({ node, block: false, ...intervalOfNode(node) })),
    ],
    (each, parent) => {
      if (parent !== undefined && !each.block && tests.ifs.has(each.node) && parent.node !== each.node) parents.set(each.node, parent);
    },
  );

  // A statement that leaves, or a block whose last statement does: its closing brace is where the block ends. Only a
  // block's own brace counts: another statement may end in the brace of a loop or an `if` that does not run.
  const blocks = new Set(tests.blocks);
  const leaves = (node: string): boolean => tests.exits.has(node) || (blocks.has(node) && tests.leaving.has(intervalOfNode(node).end));

  // What ends the program, or may. `process.exit()` ends its block as `return` does.
  const mayStop: number[] = [];
  for (const { node, callee } of tests.stops) {
    const text = tests.invokes.get(callOf.get(callee) ?? '')?.text ?? '';
    if (LOGS.test(text)) continue;
    mayStop.push(intervalOfNode(node).start);
    if (apiOf(unwrap(callee))?.key !== 'node:process#exit') continue;
    tests.exits.add(node);
    const end = tests.lasts.get(node);
    if (end !== undefined) tests.leaving.add(end);
  }
  mayStop.sort((a, b) => a - b);
  /** Whether one of the sorted `places` stands in the node. */
  const holdsOne = (places: readonly number[], node: string): boolean => {
    const { start, end } = intervalOfNode(node);
    const found = places[firstFrom(places.length, (index) => places[index] as number, start)];
    return found !== undefined && found < end;
  };

  // The functions that have a name, so that they can be called from elsewhere.
  const functions = [...tests.barriers, ...tests.laters];
  const functionAt = innermost(functions);
  const laterStarts = new Set(tests.laters.map(({ start }) => start));
  const functionNames = new Map<number, unknown>();
  for (const { name, span, from } of tests.declared) functionNames.set(from.start, declarationOf(name, span));
  for (const { pattern, value } of tests.declarators) {
    const name = named(pattern);
    const { start } = intervalOfNode(value);
    if (name !== undefined && laterStarts.has(start)) functionNames.set(start, name);
  }
  /** The tests of each function that ends the program where they fail: a call of it is made for them. */
  const checks = new Map<unknown, { readonly test: string; readonly holds: boolean }[]>();
  /** Where a call of `process.exit` stands, which ends the program wherever it is written. */
  const ended = [...tests.invokes]
    .filter(([, { callee, text }]) => /(^|\.)exit$/.test(text) && apiOf(unwrap(callee))?.key === 'node:process#exit')
    .map(([node]) => intervalOfNode(node).start)
    .sort((a, b) => a - b);

  interface Exit {
    /** The form is one that Atlas reads, so what follows is guarded. */
    readonly proven: boolean;
    /** The other side surely leaves, so a function above it in the block is called after the test, if at all. */
    readonly leaves: boolean;
    /** The other side ends more than the function it stands in, so a call of that function is made for the test. */
    readonly ends: boolean;
  }

  /** A test whose other side ends the block, or may: what follows may be protected by it. */
  function exitTest(test: string, holds: boolean, at: Interval, block: Interval, exit: Exit): void {
    guard(test, holds, { start: at.end, end: block.end }, exit.proven);
    if (exit.leaves) guard(test, holds, { start: block.start, end: at.start }, false, later);
    const holder = exit.ends ? functionAt(block.start) : undefined;
    const name = holder === undefined ? undefined : functionNames.get(holder.start);
    if (name === undefined) return;
    const found = checks.get(name);
    if (found === undefined) checks.set(name, [{ test, holds }]);
    else if (found.length < MAX_WORDS) found.push({ test, holds });
  }

  /** What an `if` whose branch gives an API a value, where it says it is missing, leaves behind it. */
  function filled(test: string, then: string, region: Interval): void {
    const { start, end } = intervalOfNode(then);
    let index = firstFrom(tests.writes.length, (at) => intervalOfNode(tests.writes[at] as string).start, start);
    let facts: readonly (Fact | undefined)[] | undefined;
    for (let seen = 0; seen < MAX_MENTIONS; seen += 1, index += 1) {
      const written = tests.writes[index];
      if (written === undefined || intervalOfNode(written).start >= end) return;
      const api = apiOf(unwrap(written));
      if (api === undefined || !api.key.includes('#')) continue;
      facts ??= leavesOf(test, false).map((leaf) => factOf(leaf.node));
      if (facts.some((fact) => fact !== undefined && ('range' in fact || fact.key === api.key))) unread.add(parentTopic(api.key), region);
    }
  }

  /**
   * Where the file asks for a member or a global and, where it is missing, ends the program, throws or skips the tests of
   * a suite. A use that this answer can reach is advice, wherever it stands: one after the question, and one in another
   * function or method than a question that stands in one.
   */
  const stopped = new Map<string, { first: number; readonly bodies: Set<number> }>();
  const bodyAt = innermost(tests.bodies);
  const startsOf = (matching: (text: string) => boolean): number[] =>
    [...tests.invokes].flatMap(([node, { text }]) => (matching(text) ? [intervalOfNode(node).start] : [])).sort((a, b) => a - b);
  const skipped = startsOf((text) => /^(this|t|ctx|context)\.skip$/.test(text));
  const hookAt = innermost([...tests.invokes].filter(([, { text }]) => HOOK.test(text)).map(([node]) => intervalOfNode(node)));
  /** How often each name of a function is written, by its declaration: once is the declaration alone. */
  const writings = new Map<unknown, number>();
  const namesOfFunctions = new Set(tests.declared.map(({ name }) => name));
  for (const { pattern, value } of tests.declarators) {
    const name = tests.identifiers.get(pattern);
    if (name !== undefined && laterStarts.has(intervalOfNode(value).start)) namesOfFunctions.add(name);
  }
  for (const [node, name] of tests.identifiers) {
    if (!namesOfFunctions.has(name)) continue;
    const declaration = declarationOf(name, spanOfNode(node));
    writings.set(declaration, (writings.get(declaration) ?? 0) + 1);
  }
  /** Note the question that the statement at `at` asks, on the way where `test` has the value `holds` and stops. */
  function stop(test: string, holds: boolean, at: number): void {
    const body = bodyAt(at);
    const name = body === undefined ? undefined : functionNames.get(body.start);
    // A function with a name that nothing else writes is never run by this file.
    if (name !== undefined && writings.get(name) === 1) return;
    for (const key of lackedBy(test, holds)) {
      let found = stopped.get(key);
      if (found === undefined) stopped.set(key, (found = { first: at, bodies: new Set() }));
      found.first = Math.min(found.first, at);
      if (body !== undefined) found.bodies.add(body.start);
    }
  }
  const stopsIn = (branch: string, at: number): boolean =>
    holdsOne(ended, branch) || holdsOne(tests.throws, branch) || (hookAt(at) !== undefined && holdsOne(skipped, branch));

  for (const [node, { test, then, alternative }] of tests.ifs) {
    if (test === undefined || then === undefined) continue;
    guard(test, true, intervalOfNode(then));
    if (alternative !== undefined) guard(test, false, intervalOfNode(alternative));
    const { start } = intervalOfNode(node);
    if (stopsIn(then, start)) stop(test, true, start);
    if (alternative !== undefined && stopsIn(alternative, start)) stop(test, false, start);
    const parent = parents.get(node);
    if (parent?.block !== true) continue;
    const at = intervalOfNode(node);
    // A branch that only returns, continues or breaks does not end what called it.
    const ends = (branch: string): boolean => holdsOne(ended, branch) || holdsOne(tests.throws, branch);
    // A statement that leaves is proven. A call in the branch may end the program, which Atlas cannot tell.
    if (leaves(then)) exitTest(test, false, at, parent, { proven: true, leaves: true, ends: ends(then) });
    else if (holdsOne(mayStop, then) && mayLack(test, false)) exitTest(test, false, at, parent, { proven: false, leaves: false, ends: true });
    if (alternative !== undefined && leaves(alternative)) {
      exitTest(test, true, at, parent, { proven: false, leaves: true, ends: ends(alternative) });
    }
    filled(test, then, { start: at.end, end: parent.end });
  }

  // The statements beside an `if`: `a || die()`, an assertion, a call of a check, and `ns.spin ??= own`.
  const blockAt = innermost(tests.blocks.map(intervalOfNode));
  /** The statement at `node` in its block, and what of the block follows it. */
  const placeOf = (node: string): { readonly at: Interval; readonly block: Interval; readonly rest: Interval } | undefined => {
    const at = intervalOfNode(node);
    const block = blockAt(at.start);
    return block === undefined ? undefined : { at, block, rest: { start: at.end, end: block.end } };
  };
  for (const { node, binary } of tests.chains) {
    const operator = operators.get(unwrap(binary));
    if (operator === undefined || (operator.op !== '||' && operator.op !== '&&')) continue;
    const call = tests.invokes.get(unwrap(operator.right));
    const place = placeOf(node);
    if (call === undefined || place === undefined || LOGS.test(call.text)) continue;
    const exits = apiOf(unwrap(call.callee))?.key === 'node:process#exit';
    if (exits) stop(operator.left, operator.op === '&&', place.at.start);
    if (!mayLack(operator.left, operator.op === '||')) continue;
    exitTest(operator.left, operator.op === '||', place.at, place.block, { proven: false, leaves: exits, ends: true });
  }
  for (const { node, callee } of tests.stops) {
    const call = callOf.get(callee);
    const text = tests.invokes.get(call ?? '')?.text ?? '';
    const argument = call === undefined ? undefined : argumentOf(call);
    const asserted = argument !== undefined && (asserts(callee, text) || (EQUALS.test(text) && tests.typeofs.has(unwrap(argument))));
    const checked = call === undefined || !/^[\w$]+$/.test(text) ? undefined : checks.get(declarationOf(text, spanOfNode(callee)));
    if (argument !== undefined && asserts(callee, text)) stop(argument, false, intervalOfNode(node).start);
    const place = asserted || checked !== undefined ? placeOf(node) : undefined;
    if (place === undefined) continue;
    if (asserted) guard(argument, true, place.rest, false);
    // The tests of one function are held as one, however many calls it has.
    if (checked !== undefined) unread.touch(`check:${String(checked[0]?.test)}`, () => aboutAll(checked), place.rest);
  }
  for (const { node, target } of tests.fills) {
    const api = apiOf(unwrap(target));
    const place = api === undefined || !api.key.includes('#') ? undefined : placeOf(node);
    if (place !== undefined) unread.add(parentTopic((api as { key: string }).key), place.rest);
  }

  // A test that a test runner skips: by its options, by the function that is chosen for it, or by `skipIf` and `runIf`.
  const chosen = new Map<unknown, string>();
  for (const { pattern, value } of tests.declarators) {
    const name = named(pattern);
    const at = unwrap(value);
    const test = tests.ternaries.get(at) ?? (operators.has(at) ? at : undefined);
    if (name !== undefined && test !== undefined) chosen.set(name, test);
  }
  /** The test that chose what is called, where it is a chosen name itself or a form of it that a test runner has. */
  function chosenFor(callee: string, text: string): string | undefined {
    const root = RUNNER_CALL.exec(text)?.[1];
    return root === undefined ? undefined : chosen.get(declarationOf(root, spanOfNode(callee)));
  }
  for (const [node, { callee, text }] of tests.invokes) {
    const at = unwrap(callee);
    const inner = tests.invokes.get(at);
    const test =
      tests.ternaries.get(at) ??
      (operators.has(at) ? at : undefined) ??
      (inner !== undefined && CONDITIONAL_RUN.test(inner.text) ? argumentOf(at) : undefined) ??
      // `it.skipIf(c).each(rows)(...)`: what is called holds the condition.
      (CONDITIONAL_CHAIN.test(text) ? at : undefined) ??
      chosenFor(callee, text);
    if (test !== undefined) unreadTest(test, intervalOfNode(node));
  }
  const callAt = innermost([...tests.invokes].map(([node, { text }]) => ({ text, ...intervalOfNode(node) })));
  for (const value of tests.skips) {
    const call = callAt(intervalOfNode(value).start);
    if (call !== undefined && TEST_CALL.test(call.text)) unreadTest(value, call);
  }

  // `ns.spin?.()` reads `ns.spin` and calls it only when it is there.
  for (const at of tests.optionals) {
    const callee = tests.endings.get(at);
    if (callee !== undefined) probe(callee, false);
  }

  // A member read into a name that is then tested is read for that test.
  const declaring: Interval[] = [];
  for (const { pattern, value } of tests.declarators) {
    const names = namesIn(tests, pattern).map(({ name, span }) => declarationOf(name, span));
    const tested = names.some((name) => testedNames.has(name));
    if (!tested && !names.some((name) => askedNames.has(name))) continue;
    // A pattern holds the reads it makes. A plain name takes the value, which counts only when it is not called.
    if (tests.identifiers.has(pattern)) probe(value, false, fallbacks);
    else if (tested) declaring.push(intervalOfNode(pattern));
    else {
      // A name that is only asked about, outside a test: its own read is made for that, and no other of the pattern.
      const { start, end } = intervalOfNode(pattern);
      let index = firstFrom(tests.leafNames.length, (at) => (tests.leafNames[at] as { at: number }).at, start);
      for (let seen = 0; seen < MAX_MENTIONS; seen += 1, index += 1) {
        const leaf = tests.leafNames[index];
        if (leaf === undefined || leaf.at >= end) break;
        if (askedNames.has(declarationOf(leaf.name, leaf.span))) declaring.push({ start: leaf.at, end: leaf.at + 1 });
      }
    }
  }

  const barrierAt = innermost(tests.barriers);
  /** No region that starts before the closest declared function around a place reaches it. */
  const floor = (at: number): number => barrierAt(at)?.start ?? 0;

  const lookups = new Map<Interval[], (at: number) => Interval | undefined>();
  /** The innermost of `regions` that holds the place. */
  function regionAt(regions: Interval[] | undefined, at: number): Interval | undefined {
    if (regions === undefined) return undefined;
    let lookup = lookups.get(regions);
    if (lookup === undefined) {
      lookup = innermost(regions);
      lookups.set(regions, lookup);
    }
    return lookup(at);
  }
  /** Whether a region holds the place and reaches it: the innermost starts last, so where it does not, none does. */
  function holds(regions: Interval[] | undefined, at: number): boolean {
    const found = regionAt(regions, at);
    return found !== undefined && found.start >= floor(at);
  }
  /** Whether a region holds the place, also from outside a function that is declared there, which proves nothing. */
  const covers = (regions: Interval[] | undefined, at: number): boolean => regionAt(regions, at) !== undefined;

  // Each version region carries the ranges of those around it, so that one lookup gives them all.
  const versionAt = innermost(versions, (region, parent) => {
    if (parent === undefined || parent.start < floor(region.start)) return;
    const both = guardedRange(parent.range, region.own);
    // Past the bound, or where no version is left, the inner test stands alone, which reports more and never less.
    if (both !== null && both.length <= MAX_COMBINED && both.split('||').length <= MAX_ALTERNATIVES) region.range = both;
  });

  return {
    probes,
    present: (key, at) => holds(presence.of(key), at),
    range(at) {
      const found = versionAt(at);
      return found !== undefined && found.start >= floor(at) ? found.range : undefined;
    },
    unread(node, key, at) {
      if (fallbacks.get(node) === key || holds(declaring, at) || holds(tried, at)) return true;
      const question = stopped.get(key);
      if (question !== undefined) {
        const body = bodyAt(at)?.start;
        if (at >= question.first || (body !== undefined && question.bodies.size > (question.bodies.has(body) ? 1 : 0))) return true;
      }
      const topics = topicsOfKey(key);
      if (topics.some((topic) => covers(unread.of(topic), at))) return true;
      // A proven test that does not reach into a declared function still says something of it.
      if (covers(presence.of(key), at) || covers(versions, at)) return true;
      // A test of the parent says nothing sure of the member, which may be newer.
      if (parentsOf(key).some((parent) => covers(presence.of(parent), at))) return true;
      const holder = functionAt(at);
      return holder !== undefined && topics.some((topic) => covers(later.of(topic), holder.start));
    },
  };
}

/** The guard around a use, or null. A static import fails before any test runs, so none protects it. */
export function guardOf(use: Pick<ApiUse, 'key' | 'span' | 'static_import'>, conditions: Conditions): Guard | null {
  if (use.static_import) return null;
  const at = position(use.span.startLine, use.span.startColumn);
  const node = nodeOf(use.span);
  if (conditions.probes.get(node) === use.key || conditions.present(use.key, at)) return { kind: 'presence' };
  const range = conditions.range(at);
  if (range !== undefined) return { kind: 'version', range };
  return conditions.unread(node, use.key, at) ? { kind: 'unread' } : null;
}
