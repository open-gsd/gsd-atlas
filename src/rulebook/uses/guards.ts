/**
 * The availability guards Atlas can prove from the code (PROF-06, D-03). A guard is a test around a use, or an early exit
 * before it, that keeps a Node without the API away from it. Only the published forms count, and only where the test is
 * of the same API as the use, resolved through the same bindings. A guard excuses nothing but a missing API.
 *
 * A read that only asks whether a member is there, as `!ns.spin` does, is no use of it, wherever the answer goes.
 *
 * A use that no published form guards is `unread`, which is advice, where the file asks anywhere whether that API, or
 * what holds it, is there (D-59): Atlas does not work out which question reaches which use. A question is matched to its
 * API through the bindings of the file. Two questions do not say which API they are about: a test by a computed name,
 * and a call in a condition that is given a name. They ask for the members whose exact name a string of the file, or of
 * that call, says. A test of the running version names no API, so it makes advice of what it stands around, and of what
 * follows where it may end the program; so does a `try` that catches.
 *
 * Every construct of the file is read once, and leaves behind the parts of the file it guards. A use is then looked up in
 * them by where it stands, so deep nesting is not walked again for each use. A proven part never reaches into a function
 * that is declared inside it: a declaration is hoisted and can be called from elsewhere. What is Node's or JavaScript's
 * own is given to these rules as a `Runtime`.
 */
import type { Span } from '../../facts/index.ts';
import type { ApiUse } from './analyse.ts';
import { innermost, intervalOf, nodeOf, position } from './bindings.ts';
import type { Interval, Target } from './bindings.ts';
import type { Match } from './queries.ts';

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
}

/** A name, a property or a string, by where it starts. */
export interface Word {
  readonly at: number;
  readonly span: Span;
  readonly text: string;
  readonly name: boolean;
}

/** What is the runtime's own, and its language's, which the rules here are given. */
export interface Runtime {
  /** The versions that the published version test written as `text` lets through when it is true. */
  versionsOf(text: string, at: Span, expressions: Expressions): string | undefined;
  /** The versions that are in both ranges, or null where none is. */
  bothRanges(outer: string, inner: string): string | null;
  /** Whether a range of a published test lets the newer versions through, and not the older ones alone. */
  newer(range: string): boolean;
  /** A word that a file which reads the running version has, so that no other file is searched for comparisons. */
  readonly versionWord: RegExp;
  /** Whether a word, with the two that follow it, reads the running version. */
  readsVersion(word: Word, next: string | undefined, after: string | undefined, expressions: Expressions): boolean;
  /** Whether a call of `key` ends the program, which makes it a published early exit. */
  exits(key: string | undefined): boolean;
  /** How a call that ends the test it stands in is written. */
  readonly skipsTest: RegExp;
  /** Whether a call written as `text`, of `key`, ends the program where its first argument is false. */
  asserts(text: string, key: () => string | undefined): boolean;
  /** The calls that ask whether their first argument is true, or has a member of a literal name. */
  readonly truth: string;
  readonly hasMember: RegExp;
  /** `x instanceof` this asks x. */
  readonly functionClass: string;
  /** A test runner: the calls that ask whether to run a test, alone or before others, and those that are tests. */
  readonly runsIf: RegExp;
  readonly runsIfChain: RegExp;
  readonly runnerCall: RegExp;
  readonly testCall: RegExp;
}

/** What the tests of one file guard. */
export interface Conditions {
  /** The API that is read, and nothing more, at a node: reading it to test it needs no guard. */
  readonly probes: ReadonlyMap<string, string>;
  /** Whether a part of the file guarded for `key` holds the place. */
  present(key: string, at: number): boolean;
  /** The versions that reach the place, or undefined where no version test guards it. */
  range(at: number): string | undefined;
  /** Whether a use of `key` at the place that no published form guards may still be one the code protects. */
  unread(key: string, at: number): boolean;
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
  const tokens: Word[] = [];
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
  /** What `||=` and `??=` give a value where it has none. */
  const fills: string[] = [];
  /** Where the block ends whose last statement is the node. */
  const lasts = new Map<string, number>();
  /** The values of the `skip` properties. */
  const skips: string[] = [];
  const returns: Interval[] = [];
  /** What each member is taken of, and where the literal names that end a member end. */
  const objects = new Map<string, string>();
  const named = new Set<number>();
  /** The strings of the file, in file order, and each once. */
  const strings: { readonly at: number; readonly text: string }[] = [];
  const said = new Set<string>();
  /** The lists, sets and maps that are written in the file. */
  const held = new Set<string>();
  /** What is given a value by assignment to its name, and that value. */
  const assigned: { readonly pattern: string; readonly value: string }[] = [];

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
      else if (name === 'fill.target') fills.push(node);
      else if (name === 'last.close') lasts.set(of('last.statement'), intervalOf(capture.span).end);
      else if (name === 'skip.value' || name === 'skip.short') skips.push(node);
      else if (name === 'assigned.name') assigned.push({ pattern: node, value: of('assigned.value') });
      else if (name === 'loop.test') loops.set(of('loop.node'), node);
      else if (name === 'try.body') tries.set(of('try.node'), node);
      else if (name === 'catch.node') catches.push(intervalOf(capture.span));
      else if (name === 'exit.node') {
        exits.add(node);
        if (capture.text.startsWith('return')) returns.push(intervalOf(capture.span));
      } else if (name === 'exit.close') leaving.add(intervalOf(capture.span).end);
      else if (name === 'block.node') blocks.push(node);
      else if (name === 'holder.node') holders.push(node);
      else if (name === 'barrier.node') barriers.push(intervalOf(capture.span));
      else if (name === 'optional.chain') optionals.push(intervalOf(capture.span).start);
      else if (name === 'member.node') {
        ending(capture.span);
        objects.set(node, of('member.object'));
      } else if (name === 'name.node') {
        ending(capture.span);
        token(capture.span, capture.text, true);
        identifiers.set(node, capture.text);
      } else if (name === 'property.name') {
        named.add(intervalOf(capture.span).end);
        token(capture.span, capture.text, false);
      } else if (name === 'index.string') {
        if (!capture.text.includes('${')) named.add(intervalOf(other('index.close').span).end);
      } else if (name === 'string.node') {
        const text = unquote(capture.text);
        token(capture.span, text, false);
        strings.push({ at: intervalOf(capture.span).start, text });
        said.add(text);
      } else if (name === 'held.value') held.add(node);
      else if (name === 'declarator.value') declarators.push({ pattern: of('declarator.name'), value: node });
      else if (name === 'declare.node') declared.push({ name: other('declare.name').text, span: other('declare.name').span, from: intervalOf(capture.span) });
      else if (name === 'leaf.name') leafNames.push({ name: capture.text, span: capture.span, at: intervalOf(capture.span).start });
      else if (name === 'bag.value') bags.add(node);
    }
  }
  operatorTokens.sort((a, b) => a.start - b.start);
  tokens.sort((a, b) => a.at - b.at);
  strings.sort((a, b) => a.at - b.at);
  // Nested parts end at one place, so each list is searched and not walked.
  for (const parts of followers.values()) parts.sort((a, b) => intervalOfNode(a).start - intervalOfNode(b).start);
  leafNames.sort((a, b) => a.at - b.at);
  passed.sort((a, b) => intervalOfNode(a).start - intervalOfNode(b).start);
  returns.sort((a, b) => a.start - b.start);
  // A name that a declarator or an assignment gives a value, in file order.
  const bindings = [...declarators, ...assigned].sort((a, b) => intervalOfNode(a.pattern).start - intervalOfNode(b.pattern).start);
  return {
    nots, typeofs, binaries, texts, operatorTokens, followers, ifs, ternaries, loops, tries, catches, elses, exits, leaving,
    blocks, holders, barriers, optionals, endings, tokens, identifiers, passed, bindings, declared, leafNames, invokes,
    arguments_, stops, chains, fills, lasts, skips, returns, bags, objects, named, strings, said, held,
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
const IN_TEST = /^(['"])([^'"\\]*)\1\s+in\b/;
/** The most names, properties and strings of one test that are looked at. A longer test is unreadable either way. */
const MAX_MENTIONS = 200;
/** The longest member path whose holders are looked up. */
const MAX_PARENTS = 8;
/** Stands for a name that the code computes: no name that a file can write. */
const ANY_NAME = '\u0000';

/** What holds a member: `m#a` and `m#a.b` for `m#a.b.c`. Testing one of them asks for what the member is taken of. */
function parentsOf(key: string): string[] {
  const hash = key.indexOf('#');
  if (hash === -1) return [];
  const path = key.slice(hash + 1).split('.');
  if (path.length > MAX_PARENTS) return [];
  return path.slice(1).map((_, length) => `${key.slice(0, hash)}#${path.slice(0, length + 1).join('.')}`);
}

/** Whether one of the sorted `places` stands in the interval. */
function holdsOne(places: readonly number[], { start, end }: Interval): boolean {
  const found = places[firstFrom(places.length, (index) => places[index] as number, start)];
  return found !== undefined && found < end;
}

/**
 * Undefined where no word of the file can read the running version. Else whether a node compares it, however it compares it: an operator with the version on one side, or a
 * call that takes it or is a method of it, written there or reached through a name declared from such a comparison, or
 * through a function of the file that returns one. A version that is only mentioned, or held in an object, is none.
 */
function versionsIn(tests: Tests, comparisons: Iterable<string>, expressions: Expressions, runtime: Runtime) {
  const { tokens, bags } = tests;
  if (!tokens.some(({ text }) => runtime.versionWord.test(text))) return undefined;
  const read: (boolean | undefined)[] = [];
  const direct = (index: number): boolean =>
    (read[index] ??= runtime.readsVersion(tokens[index] as Word, tokens[index + 1]?.text, tokens[index + 2]?.text, expressions));
  function has(node: string, is: (word: Word, index: number) => boolean): boolean {
    const { start, end } = intervalOfNode(node);
    let index = firstFrom(tokens.length, (at) => (tokens[at] as Word).at, start);
    for (let seen = 0; seen < MAX_MENTIONS; seen += 1, index += 1) {
      const word = tokens[index];
      if (word === undefined || word.at >= end) return false;
      if (is(word, index)) return true;
    }
    return false;
  }
  /** Names of one kind, known by their declaration. */
  function kind() {
    const spelled = new Set<string>();
    const declarations = new Set<unknown>();
    return {
      add({ name, span }: Written): void {
        spelled.add(name);
        declarations.add(expressions.declarationOf(name, span));
      },
      has: ({ name, text, span }: Word): boolean => name && spelled.has(text) && declarations.has(expressions.declarationOf(text, span)),
    };
  }
  const values = kind();
  const answers = kind();
  const reads = (node: string): boolean => has(node, (word, index) => direct(index) || values.has(word));
  for (const { pattern, value } of tests.bindings) {
    if (!bags.has(value) && reads(value)) for (const name of namesIn(tests, pattern)) values.add(name);
  }

  const takes = ([node, { callee }]: [string, { readonly callee: string }]): boolean => {
    const argument = tests.arguments_.get(intervalOfNode(node).end);
    return reads(callee) || (argument !== undefined && !bags.has(argument) && reads(argument));
  };
  const comparing = [...[...comparisons].filter(reads), ...[...tests.invokes].filter(takes).map(([node]) => node)]
    .map((node) => intervalOfNode(node).start)
    .sort((a, b) => a - b);
  const compared = (node: string): boolean => holdsOne(comparing, intervalOfNode(node)) || has(node, answers.has);

  const returned = (from: Interval): boolean => {
    let index = firstFrom(tests.returns.length, (at) => (tests.returns[at] as Interval).start, from.start);
    for (let seen = 0; seen < MAX_MENTIONS; seen += 1, index += 1) {
      const each = tests.returns[index];
      if (each === undefined || each.start >= from.end) return false;
      if (holdsOne(comparing, each)) return true;
    }
    return false;
  };
  // In file order, so that an answer that is declared from an earlier one is one too.
  const sources = [
    ...tests.declared.map((each) => ({ start: each.from.start, gives: () => returned(each.from), names: () => [each] })),
    ...tests.bindings.map(({ pattern, value }) => ({ start: intervalOfNode(pattern).start, gives: () => compared(value), names: () => namesIn(tests, pattern) })),
  ].sort((a, b) => a.start - b.start);
  for (const { gives, names } of sources) if (gives()) for (const name of names()) answers.add(name);
  return { compared, reads };
}

/**
 * What the tests of one file say. `uses` are what the file uses, by key and place: a member that a pattern takes into a
 * name that is then tested is asked for where the pattern takes it.
 */
export function conditionsOf(
  matches: readonly Match[],
  expressions: Expressions,
  runtime: Runtime,
  uses: readonly Pick<ApiUse, 'key' | 'span'>[],
): Conditions {
  const tests = syntaxOfTests(matches);
  const { unwrap, apiOf, resolve } = expressions;
  /** What an API is read at, and nothing more, to test it. */
  const probes = new Map<string, string>();
  /** The members and globals that the file asks about, anywhere and in any form (D-59). */
  const asked = new Set<string>();
  const presence = new Map<string, Interval[]>();
  const versions: VersionRegion[] = [];
  /** The bodies of the `try` statements that catch. */
  const tried: Interval[] = [];
  /** What stands around or after a comparison with the running version. */
  const compared: Interval[] = [];

  const operators = new Map<string, Operator>();
  const comparisons = new Map<string, Operator>();
  for (const [node, left] of tests.binaries) {
    const found = operatorOf(tests, node, left);
    if (found !== undefined) (JOINING.has(found.op) ? operators : comparisons).set(node, found);
  }

  function note(key: string | undefined): void {
    if (key?.includes('#') === true) asked.add(key);
  }
  /** The holders, as the start of their members' keys, that a test asks by a computed name. */
  const askedIn = new Set<string>();
  /** The names that a condition gives a call. */
  const given = new Set<string>();
  /** Say that a test asks for a member of what is at `holder` by a name that the code computes. */
  function askAny(holder: string): void {
    const key = apiOf(unwrap(holder), [ANY_NAME])?.key;
    if (key?.endsWith(ANY_NAME) === true) askedIn.add(key.slice(0, -ANY_NAME.length));
  }
  /** `ns[name]`: a member that is taken by no literal name. */
  function computed(node: string): void {
    const object = tests.objects.get(node);
    if (object !== undefined && !tests.named.has(intervalOfNode(node).end)) askAny(object);
  }
  /**
   * Say that the expression at `node` is read to be tested. `typed`: by `typeof`, which may read what is not there.
   * `silent`: the read is no use.
   */
  function probe(node: string, typed: boolean, silent = true): void {
    const at = unwrap(node);
    computed(at);
    const api = apiOf(at);
    if (api === undefined || (api.bare && !typed)) return;
    note(api.key);
    if (silent) probes.set(at, api.key);
  }

  /** The declaration that the node names, where it is a name. */
  function named(node: string): unknown {
    const name = tests.identifiers.get(node);
    return name === undefined ? undefined : expressions.declarationOf(name, spanOfNode(node));
  }
  /** The names that are tested, anywhere in the file. */
  const testedNames = new Set<unknown>();
  function noteName(node: string): void {
    const found = named(unwrap(node));
    if (found !== undefined) testedNames.add(found);
  }
  /**
   * Say that the expression at `node` is read only to ask whether it is there. Only a member or a global can be asked for:
   * a module that is missing fails where it is loaded.
   */
  function ask(node: string | undefined): void {
    if (node === undefined) return;
    noteName(node);
    const at = unwrap(node);
    computed(at);
    const api = apiOf(at);
    if (api === undefined || api.bare || !api.key.includes('#')) return;
    probes.set(at, api.key);
    note(api.key);
  }
  for (const argument of tests.typeofs.values()) {
    probe(argument, true);
    noteName(argument);
  }
  for (const argument of tests.nots.values()) ask(argument);
  for (const [node, { op, left, right }] of comparisons) {
    const text = tests.texts.get(node) ?? '';
    if (NOTHING_TEST.test(text)) ask(left);
    else if (REVERSED_NOTHING_TEST.test(text)) ask(right);
    else if (op === 'instanceof' && tests.identifiers.get(unwrap(right)) === runtime.functionClass && resolve(runtime.functionClass, spanOfNode(right)) === undefined) ask(left);
  }
  /** `'spin' in ns`: the member that is asked for. */
  function memberIn(node: string): string | undefined {
    const operator = operators.get(node);
    const member = operator?.op === 'in' ? IN_TEST.exec(tests.texts.get(node) ?? '')?.[2] : undefined;
    return member === undefined ? undefined : apiOf(unwrap((operator as Operator).right), [member])?.key;
  }
  for (const [node, { op, right }] of operators) {
    if (op !== 'in') continue;
    const key = memberIn(node);
    if (key === undefined) askAny(right);
    else note(key);
  }
  for (const target of tests.fills) {
    computed(unwrap(target));
    note(apiOf(unwrap(target))?.key);
  }

  /** The names that are declared as a list, a set or a map of the file. */
  const collections = new Set<unknown>();
  for (const { pattern, value } of tests.bindings) {
    const found = tests.held.has(unwrap(value)) ? named(pattern) : undefined;
    if (found !== undefined) collections.add(found);
  }
  /**
   * A call that a condition asks, given a name as a string, as `canUse('spin')`. A method of a list, a set or a map of
   * the file asks what it holds, and a question that names the holder is read by that holder.
   */
  function noteGiven(leaf: string): void {
    const call = tests.invokes.get(leaf);
    if (call === undefined || runtime.hasMember.test(call.text)) return;
    const dot = call.text.indexOf('.');
    if (dot !== -1 && collections.has(expressions.declarationOf(call.text.slice(0, dot), spanOfNode(call.callee)))) return;
    const { strings } = tests;
    const { end } = intervalOfNode(leaf);
    let index = firstFrom(strings.length, (at) => (strings[at] as { at: number }).at, intervalOfNode(call.callee).end);
    for (let seen = 0; seen < MAX_MENTIONS; seen += 1, index += 1) {
      const string = strings[index];
      if (string === undefined || string.at >= end) return;
      given.add(string.text);
    }
  }

  /** The first argument of the call at `node`. */
  const argumentOf = (node: string): string | undefined => tests.arguments_.get(intervalOfNode(node).end);
  const asserts = (callee: string, text: string): boolean => runtime.asserts(text, () => apiOf(unwrap(callee))?.key);
  for (const [node, { callee, text }] of tests.invokes) {
    const argument = argumentOf(node);
    if (argument === undefined) continue;
    const truth = text === runtime.truth && resolve(text, spanOfNode(callee)) === undefined;
    if (truth || runtime.runsIf.test(text) || asserts(callee, text)) {
      ask(argument);
      for (const leaf of leavesOf(argument, true)) noteGiven(leaf.node);
    }
    if (!runtime.hasMember.test(text) || resolve(text.slice(0, text.indexOf('.')), spanOfNode(callee)) !== undefined) continue;
    const word = tests.tokens[firstFrom(tests.tokens.length, (at) => (tests.tokens[at] as Word).at, intervalOfNode(argument).end)];
    if (word === undefined || word.at >= intervalOfNode(node).end) continue;
    if (word.name) askAny(argument);
    else note(apiOf(unwrap(argument), [word.text])?.key);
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

  /** What a leaf proves, when it is a published form. */
  function factOf(leaf: string): Fact | undefined {
    const range = runtime.versionsOf(tests.texts.get(leaf) ?? '', spanOfNode(leaf), expressions);
    if (range !== undefined) return { when: true, range };
    if (operators.get(leaf)?.op === 'in') {
      const key = memberIn(leaf);
      return key === undefined ? undefined : { key, when: true };
    }
    const left = tests.binaries.get(leaf);
    if (left !== undefined) {
      const argument = tests.typeofs.get(unwrap(left));
      const compared_ = TYPE_TEST.exec(tests.texts.get(leaf) ?? '');
      if (argument === undefined || compared_ === null) return undefined;
      const api = apiOf(unwrap(argument));
      const when = (compared_[3] === 'function') === (compared_[1] as string).startsWith('=');
      return api === undefined ? undefined : { key: api.key, when };
    }
    const api = apiOf(leaf);
    return api === undefined ? undefined : { key: api.key, when: true, bare: api.bare };
  }

  /** A leaf of a test asks for the name that it is, or for the members that its call is given. */
  function noteLeaf(leaf: string): void {
    if (!tests.invokes.has(leaf)) return noteName(leaf);
    noteGiven(leaf);
    const { passed } = tests;
    const { start, end } = intervalOfNode(leaf);
    let index = firstFrom(passed.length, (at) => intervalOfNode(passed[at] as string).start, start);
    for (let seen = 0; seen < MAX_MENTIONS; seen += 1, index += 1) {
      const argument = passed[index];
      if (argument === undefined || intervalOfNode(argument).start >= end) return;
      probe(argument, false, false);
    }
  }

  /**
   * Read a test that guards `region` where it has the value `holds`. With `proving` false it is one that guards nothing
   * there, such as the left of `||`.
   */
  function guard(test: string, holds: boolean, region: Interval, proving = true): void {
    for (const leaf of leavesOf(test, holds)) {
      probe(leaf.node, false, proving);
      noteLeaf(leaf.node);
      const fact = proving ? factOf(leaf.node) : undefined;
      if (fact === undefined || !leaf.sure || fact.when !== leaf.holds) continue;
      if ('range' in fact) versions.push({ ...region, own: fact.range, range: fact.range });
      else if (fact.key.includes('#') && fact.bare !== true) {
        // A module that is missing fails where it is loaded, so only a member or a global can be tested for.
        const regions = presence.get(fact.key);
        if (regions === undefined) presence.set(fact.key, [region]);
        else regions.push(region);
      }
    }
  }

  const version = versionsIn(tests, comparisons.keys(), expressions, runtime);
  /** Say that `region` stands around or after `test`, which counts where it compares the version. */
  function around(test: string, region: Interval): void {
    if (version?.compared(test) === true) compared.push(region);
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
    for (const side of sides) {
      const region = { start: intervalOfNode(side).end, end };
      guard(side, op !== '||', region, op === '&&');
      around(side, region);
    }
  }

  // Between the test and the alternative stands the consequence.
  for (const [node, test] of tests.ternaries) {
    const alternative = lastPart(tests, node, intervalOfNode(test).end);
    if (alternative === undefined) continue;
    guard(test, true, { start: intervalOfNode(test).end, end: intervalOfNode(alternative).start });
    guard(test, false, intervalOfNode(alternative));
    around(test, { start: intervalOfNode(test).end, end: intervalOfNode(node).end });
  }

  // A loop or a `switch` compares what it is given, so a version that is read there counts.
  for (const [node, test] of tests.loops) {
    const region = { start: intervalOfNode(test).end, end: intervalOfNode(node).end };
    guard(test, true, region, false);
    if (version !== undefined && (version.compared(test) || version.reads(test))) compared.push(region);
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
  const blockAt = innermost(tests.blocks.map(intervalOfNode));
  /** What of its block follows the statement at `node`. */
  const restOf = (node: string): Interval | undefined => {
    const { start, end } = intervalOfNode(node);
    const block = blockAt(start);
    return block === undefined ? undefined : { start: end, end: block.end };
  };

  // What ends the program or a test. `process.exit()` ends its block as `return` does; an assertion ends it too.
  const callOf = new Map([...tests.invokes].map(([node, { callee }]) => [callee, node]));
  const ending: number[] = [];
  for (const { node, callee } of tests.stops) {
    const call = callOf.get(callee);
    const text = tests.invokes.get(call ?? '')?.text ?? '';
    const exits = runtime.exits(apiOf(unwrap(callee))?.key);
    if (exits || runtime.skipsTest.test(text)) ending.push(intervalOfNode(node).start);
    if (exits) {
      tests.exits.add(node);
      const end = tests.lasts.get(node);
      if (end !== undefined) tests.leaving.add(end);
    }
    const argument = call === undefined ? undefined : argumentOf(call);
    const rest = argument !== undefined && asserts(callee, text) ? restOf(node) : undefined;
    if (rest !== undefined) around(argument as string, rest);
  }
  ending.sort((a, b) => a - b);
  const ends = (branch: string): boolean => leaves(branch) || holdsOne(ending, intervalOfNode(branch));
  // A call of a plain name may end the program, as `fail()` often does. Atlas does not follow it.
  const plain = (callee: string): boolean => tests.identifiers.has(unwrap(callee));
  const calls = tests.stops.filter(({ callee }) => plain(callee)).map(({ node }) => node);
  const called = new Set(calls);
  const callEnds = new Set(calls.map((node) => tests.lasts.get(node)));
  const endsInCall = (branch: string): boolean => called.has(branch) || (blocks.has(branch) && callEnds.has(intervalOfNode(branch).end));
  /**
   * Whether what runs where `test` has the value `holds` is for the newer versions, as with `major >= 22` and
   * `!(major < 22)`. Such a branch protects nothing after it, whatever it calls.
   */
  function forNewer(test: string, holds: boolean): boolean {
    return leavesOf(test, holds).some((leaf) => {
      const range = runtime.versionsOf(tests.texts.get(leaf.node) ?? '', spanOfNode(leaf.node), expressions);
      if (range !== undefined) return leaf.holds && runtime.newer(range);
      const comparison = comparisons.get(leaf.node);
      if (version === undefined || comparison === undefined || !/^[<>]/.test(comparison.op)) return false;
      const onLeft = version.reads(comparison.left);
      if (!onLeft && !version.reads(comparison.right)) return false;
      return leaf.holds === (comparison.op.startsWith('>') === onLeft);
    });
  }
  /** Whether the branch may end the program for the versions that its test lets through to it. */
  const mayEnd = (test: string, holds: boolean, branch: string): boolean => ends(branch) || (endsInCall(branch) && !forNewer(test, holds));

  // `a || process.exit(1)` and `a && process.exit(1)`, and the same with a call of a plain name.
  for (const { node, binary } of tests.chains) {
    const operator = operators.get(unwrap(binary));
    if (operator === undefined || (operator.op !== '||' && operator.op !== '&&')) continue;
    const call = tests.invokes.get(unwrap(operator.right));
    if (call === undefined) continue;
    const stops = runtime.exits(apiOf(unwrap(call.callee))?.key) || (plain(call.callee) && !forNewer(operator.left, operator.op === '&&'));
    const rest = stops ? restOf(node) : undefined;
    if (rest !== undefined) around(operator.left, rest);
  }

  for (const [node, { test, then, alternative }] of tests.ifs) {
    if (test === undefined || then === undefined) continue;
    guard(test, true, intervalOfNode(then));
    around(test, intervalOfNode(then));
    if (alternative !== undefined) {
      guard(test, false, intervalOfNode(alternative));
      around(test, intervalOfNode(alternative));
    }
    const parent = parents.get(node);
    if (parent?.block !== true) continue;
    const rest = { start: intervalOfNode(node).end, end: parent.end };
    if (leaves(then)) guard(test, false, rest);
    if (mayEnd(test, true, then) || (alternative !== undefined && mayEnd(test, false, alternative))) around(test, rest);
  }

  // A test that a test runner skips: by its options, by the function that is chosen for it, or by `skipIf` and `runIf`.
  // Only a test of the version is asked for here, so a file that reads none is not searched.
  if (version !== undefined) {
    const chosen = new Map<unknown, string>();
    for (const { pattern, value } of tests.bindings) {
      const name = named(pattern);
      const at = unwrap(value);
      const test = tests.ternaries.get(at) ?? (operators.has(at) ? at : undefined);
      if (name !== undefined && test !== undefined) chosen.set(name, test);
    }
    /** The test that chose what is called, where it is a chosen name itself or a form of it that a test runner has. */
    function chosenFor(callee: string, text: string): string | undefined {
      const root = chosen.size === 0 ? undefined : runtime.runnerCall.exec(text)?.[1];
      return root === undefined ? undefined : chosen.get(expressions.declarationOf(root, spanOfNode(callee)));
    }
    for (const [node, { callee, text }] of tests.invokes) {
      const at = unwrap(callee);
      const inner = tests.invokes.get(at);
      const test =
        tests.ternaries.get(at) ??
        (operators.has(at) ? at : undefined) ??
        (inner !== undefined && runtime.runsIf.test(inner.text) ? argumentOf(at) : undefined) ??
        // `it.skipIf(c).each(rows)(...)`: what is called holds the condition. The text is searched only where it counts.
        (version.compared(at) && runtime.runsIfChain.test(text) ? at : undefined) ??
        chosenFor(callee, text);
      if (test !== undefined) around(test, intervalOfNode(node));
    }
    const callAt = innermost([...tests.invokes].map(([node, { text }]) => ({ text, ...intervalOfNode(node) })));
    for (const value of tests.skips) {
      const call = version.compared(value) ? callAt(intervalOfNode(value).start) : undefined;
      if (call !== undefined && runtime.testCall.test(call.text)) compared.push(call);
    }
  }

  // `ns.spin?.()` reads `ns.spin` and calls it only when it is there.
  for (const at of tests.optionals) {
    const callee = tests.endings.get(at);
    if (callee === undefined) continue;
    probe(callee, false);
    noteName(callee);
  }

  // A member read into a name that is then tested is asked for: the read itself, or where a pattern takes it.
  const taken = new Set<number>();
  for (const { pattern, value } of tests.bindings) {
    if (tests.identifiers.has(pattern)) {
      if (testedNames.has(named(pattern))) probe(value, false, false);
      continue;
    }
    for (const { name, span } of namesIn(tests, pattern)) if (testedNames.has(expressions.declarationOf(name, span))) taken.add(intervalOf(span).start);
  }
  for (const { key, span } of uses) if (taken.has(position(span.startLine, span.startColumn))) note(key);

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

  // Each version region carries the ranges of those around it, so that one lookup gives them all.
  const versionAt = innermost(versions, (region, parent) => {
    if (parent === undefined || parent.start < floor(region.start)) return;
    const both = runtime.bothRanges(parent.range, region.own);
    // Past the bound, or where no version is left, the inner test stands alone, which reports more and never less.
    if (both !== null && both.length <= MAX_COMBINED && both.split('||').length <= MAX_ALTERNATIVES) region.range = both;
  });

  /** Whether a computed or a given name may ask for `key`, or for what holds it. */
  function askedByName(key: string): boolean {
    const hash = key.indexOf('#');
    if (hash === -1) return false;
    const path = key.slice(hash + 1).split('.');
    if (path.length > MAX_PARENTS) return false;
    let holder = key.slice(0, hash + 1);
    for (const member of path) {
      if (given.has(member) || (askedIn.has(holder) && tests.said.has(member))) return true;
      holder = `${holder}${member}.`;
    }
    return false;
  }

  return {
    probes,
    present: (key, at) => holds(presence.get(key), at),
    range(at) {
      const found = versionAt(at);
      return found !== undefined && found.start >= floor(at) ? found.range : undefined;
    },
    // Around a comparison with the version nothing is proven, so it reaches into the functions declared there.
    unread: (key, at) =>
      asked.has(key) || parentsOf(key).some((parent) => asked.has(parent)) || askedByName(key) || regionAt(compared, at) !== undefined || holds(tried, at),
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
  return conditions.unread(use.key, at) ? { kind: 'unread' } : null;
}
