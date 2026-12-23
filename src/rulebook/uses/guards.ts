/**
 * The availability guards Atlas can prove from the code (PROF-06, D-03). A guard is a test around a use, or an early exit
 * before it, that keeps a Node without the API away from it. Only the published forms count, and only where the test is
 * of the same API as the use, resolved through the same bindings. A guard excuses nothing but a missing API.
 *
 * Every construct of the file is read once, and leaves behind the parts of the file it guards. A use is then looked up in
 * them by where it stands, so deep nesting is not walked again for each use. A part never reaches into a function that is
 * declared inside it: a declaration is hoisted and can be called from elsewhere.
 */
import type { Span } from '../../facts/index.ts';
import type { ApiUse } from './analyse.ts';
import { innermost, intervalOf, nodeOf, position } from './bindings.ts';
import type { Interval } from './bindings.ts';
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
  { id: 'early_exit', title: 'An early exit before the use, in the same block', example: 'function run() {\n  if (!widgets.spin) return;\n  widgets.spin();\n}' },
];

/** The versions that are both in `engines` and let through by a guard's `range`, or null. */
export function guardedRange(_engines: string, _range: string): string | null {
  return null;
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
}

/** What the tests of one file guard. */
export interface Conditions {
  /** The API that is read, and nothing more, at a node: reading it to test it needs no guard. */
  readonly probes: ReadonlyMap<string, string>;
  /** Whether a part of the file guarded for `key` holds the place. */
  present(key: string, at: number): boolean;
}

/** One side of a test, and whether the test says anything about it on the way taken. */
interface Leaf {
  readonly node: string;
  /** The value the leaf has on the way taken. */
  readonly holds: boolean;
  /** False where the test does not say: one side of `||`, say. */
  readonly sure: boolean;
}

interface Part {
  readonly test?: string;
  readonly then?: string;
  readonly alternative?: string;
}

const intervalOfNode = (node: string): Interval => {
  const [startLine, startColumn, endLine, endColumn] = node.split(':').map(Number) as [number, number, number, number];
  return { start: position(startLine, startColumn), end: position(endLine, endColumn) };
};

/** What the matches say about the tests of one file. */
function syntaxOfTests(matches: readonly Match[]) {
  const nots = new Map<string, string>();
  const typeofs = new Map<string, string>();
  /** The left side of every binary node. */
  const binaries = new Map<string, string>();
  const texts = new Map<string, string>();
  const tokens: (Interval & { readonly text: string })[] = [];
  /** The nodes that follow an operator or a `:`, by where they end. */
  const followers = new Map<number, string[]>();
  const ifs = new Map<string, Part>();
  /** The test of every conditional expression. */
  const ternaries = new Map<string, string>();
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

  const ending = (span: Span): void => {
    const { start, end } = intervalOf(span);
    const known = endings.get(end);
    if (known === undefined || intervalOfNode(known).start > start) endings.set(end, nodeOf(span));
  };
  const part = (node: string, found: Part): void => void ifs.set(node, { ...ifs.get(node), ...found });

  for (const match of matches) {
    for (const [name, capture] of match) {
      const node = nodeOf(capture.span);
      const of = (other: string): string => nodeOf((match.get(other) as { readonly span: Span }).span);
      if (name === 'not.node') nots.set(node, of('not.argument'));
      else if (name === 'typeof.node') typeofs.set(node, of('typeof.argument'));
      else if (name === 'binary.node') {
        binaries.set(node, of('binary.left'));
        texts.set(node, capture.text);
      } else if (name === 'logic.token') tokens.push({ ...intervalOf(capture.span), text: capture.text });
      else if (name === 'after.token') {
        const { end } = intervalOf(capture.span);
        const list = followers.get(end) ?? [];
        followers.set(end, list);
        list.push(node);
      } else if (name === 'if.test') part(of('if.node'), { test: node });
      else if (name === 'if.then') part(of('if.node'), { then: node });
      else if (name === 'else.body') elses.push({ node: of('else.node'), body: node });
      else if (name === 'ternary.test') ternaries.set(of('ternary.node'), node);
      else if (name === 'exit.node') exits.add(node);
      else if (name === 'exit.close') leaving.add(intervalOf(capture.span).end);
      else if (name === 'block.node') blocks.push(node);
      else if (name === 'holder.node') holders.push(node);
      else if (name === 'barrier.node') barriers.push(intervalOf(capture.span));
      else if (name === 'optional.chain') optionals.push(intervalOf(capture.span).start);
      else if (name === 'name.node' || name === 'member.node') ending(capture.span);
    }
  }
  tokens.sort((a, b) => a.start - b.start);
  // Nested parts end at one place, so each list is searched and not walked.
  for (const parts of followers.values()) parts.sort((a, b) => intervalOfNode(a).start - intervalOfNode(b).start);
  return { nots, typeofs, binaries, texts, tokens, followers, ifs, ternaries, elses, exits, leaving, blocks, holders, barriers, optionals, endings };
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
  const { tokens } = tests;
  const token = tokens[firstFrom(tokens.length, (index) => (tokens[index] as Interval).start, intervalOfNode(left).end)];
  if (token === undefined || token.start >= intervalOfNode(node).end) return undefined;
  // A token further in belongs to another node: its right side does not end where this one does.
  const right = lastPart(tests, node, token.end);
  return right === undefined ? undefined : { op: token.text, left, right };
}

const TYPE_TEST = /(===|!==|==|!=)\s*(['"])(function|undefined)\2$/;
const IN_TEST = /^(['"])([^'"\\]*)\1\s+in\b/;

export function conditionsOf(matches: readonly Match[], expressions: Expressions): Conditions {
  const tests = syntaxOfTests(matches);
  const { unwrap, apiOf } = expressions;
  const probes = new Map<string, string>();
  const presence = new Map<string, Interval[]>();

  const operators = new Map<string, Operator>();
  for (const [node, left] of tests.binaries) {
    const found = operatorOf(tests, node, left);
    if (found !== undefined) operators.set(node, found);
  }

  /** Say that the expression at `node` is read to be tested. `typed`: by `typeof`, which may read what is not there. */
  function probe(node: string, typed: boolean): void {
    const at = unwrap(node);
    const api = apiOf(at);
    if (api !== undefined && (typed || !api.bare)) probes.set(at, api.key);
  }
  for (const argument of tests.typeofs.values()) probe(argument, true);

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

  /** The API a leaf proves to be there, and the value the leaf has when it does. */
  function presenceOf(leaf: string): { readonly key: string; readonly when: boolean } | undefined {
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
    return api === undefined || api.bare ? undefined : { key: api.key, when: true };
  }

  /** Read a test that guards `region` where it has the value `holds`. */
  function guard(test: string, holds: boolean, region: Interval): void {
    for (const leaf of leavesOf(test, holds)) {
      probe(leaf.node, false);
      const fact = leaf.sure ? presenceOf(leaf.node) : undefined;
      // A module that is missing fails where it is loaded, so only a member or a global can be tested for.
      if (fact === undefined || fact.when !== leaf.holds || !fact.key.includes('#')) continue;
      const regions = presence.get(fact.key) ?? [];
      presence.set(fact.key, regions);
      regions.push(region);
    }
  }

  // `a && b && c`: each side but the last guards everything to its right. A chain is read whole, once.
  const read = new Set<string>();
  const outermost = [...operators.keys()].map((node) => ({ node, ...intervalOfNode(node) })).sort((a, b) => a.start - b.start || b.end - a.end);
  for (const { node, end } of outermost) {
    if (read.has(node) || operators.get(node)?.op !== '&&') continue;
    const sides: string[] = [];
    const open = [node];
    for (let next = open.pop(); next !== undefined; next = open.pop()) {
      const at = unwrap(next);
      const operator = operators.get(at);
      if (operator?.op === '&&') {
        read.add(at);
        open.push(operator.right, operator.left);
      } else sides.push(at);
    }
    sides.pop();
    for (const side of sides) guard(side, true, { start: intervalOfNode(side).end, end });
  }

  // Between the test and the alternative stands the consequence.
  for (const [node, test] of tests.ternaries) {
    const alternative = lastPart(tests, node, intervalOfNode(test).end);
    if (alternative === undefined) continue;
    guard(test, true, { start: intervalOfNode(test).end, end: intervalOfNode(alternative).start });
    guard(test, false, intervalOfNode(alternative));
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
  const parents = new Map<string, { readonly end: number; readonly block: boolean }>();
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

  // A statement that leaves, or a block whose last statement does: its closing brace is where the block ends.
  const leaves = (node: string): boolean => tests.exits.has(node) || tests.leaving.has(intervalOfNode(node).end);

  for (const [node, { test, then, alternative }] of tests.ifs) {
    if (test === undefined || then === undefined) continue;
    guard(test, true, intervalOfNode(then));
    if (alternative !== undefined) guard(test, false, intervalOfNode(alternative));
    const parent = parents.get(node);
    if (parent?.block === true && leaves(then)) guard(test, false, { start: intervalOfNode(node).end, end: parent.end });
  }

  // `ns.spin?.()` reads `ns.spin` and calls it only when it is there.
  for (const at of tests.optionals) {
    const callee = tests.endings.get(at);
    if (callee !== undefined) probe(callee, false);
  }

  const barrierAt = innermost(tests.barriers);
  const lookups = new Map<Interval[], (at: number) => Interval | undefined>();
  /** Whether one of `regions` holds the place, with no declared function in between. */
  function holds(regions: Interval[] | undefined, at: number): boolean {
    if (regions === undefined) return false;
    let lookup = lookups.get(regions);
    if (lookup === undefined) {
      lookup = innermost(regions);
      lookups.set(regions, lookup);
    }
    // The innermost region starts last, so where it starts before the function, all of them do.
    const found = lookup(at);
    return found !== undefined && found.start >= (barrierAt(at)?.start ?? 0);
  }

  return { probes, present: (key, at) => holds(presence.get(key), at) };
}

/** The guard around a use, or null. A static import fails before any test runs, so none protects it. */
export function guardOf(use: Pick<ApiUse, 'key' | 'span' | 'static_import'>, conditions: Conditions): Guard | null {
  if (use.static_import) return null;
  const at = position(use.span.startLine, use.span.startColumn);
  if (conditions.probes.get(nodeOf(use.span)) === use.key || conditions.present(use.key, at)) return { kind: 'presence' };
  return null;
}
