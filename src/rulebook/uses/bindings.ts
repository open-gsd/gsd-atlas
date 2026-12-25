/**
 * Which name means which import, scope by scope (RULE-05). A name is what its closest declaration says it is, and a
 * declaration counts throughout its scope, as the language hoists it. A name that is declared twice in one scope, or given
 * another value anywhere, proves nothing. Types are not looked at: a declaration can only take a proof away.
 */
import type { Span } from '../../facts/index.ts';
import type { Capture } from '../../grammar-engine/index.ts';
import { matchesOf } from './queries.ts';
import { ENTRY_WORK } from './work.ts';
import type { Spend } from './work.ts';

/** One node of the file, by where it stands. */
export const nodeOf = (span: Span): string =>
  `${String(span.startLine)}:${String(span.startColumn)}:${String(span.endLine)}:${String(span.endColumn)}`;

/** A place as one number, in file order. A column is below the source cap, which is below this factor. */
export const position = (line: number, column: number): number => line * 0x40_0000 + column;

/** A part of the file, from `start` up to `end`. */
export interface Interval {
  readonly start: number;
  readonly end: number;
}

export const intervalOf = (span: Span): Interval => ({
  start: position(span.startLine, span.startColumn),
  end: position(span.endLine, span.endColumn),
});

/**
 * Whether `part` is a smaller part of `whole`. A walk that follows links from node to node ends only where no link leads
 * back, so every such link is noted only where this holds. A node that the parser made up has no width: in broken code,
 * what stands around it then has the very span of what it holds.
 */
export function smallerPart(part: Interval, whole: Interval): boolean {
  return part.start >= whole.start && part.end <= whole.end && (part.start !== whole.start || part.end !== whole.end);
}

/**
 * Which of `intervals` closest around a place holds it. They are the spans of syntax nodes, so two of them nest or lie
 * apart. `onParent` is told each one's closest holder. A lookup is a binary search, however deep the nesting.
 */
export function innermost<T extends Interval>(intervals: readonly T[], onParent?: (each: T, parent: T | undefined) => void): (at: number) => T | undefined {
  const froms: number[] = [];
  const holders: (T | undefined)[] = [];
  const open: T[] = [];
  const mark = (from: number): void => {
    froms.push(from);
    holders.push(open.at(-1));
  };
  const closeUpTo = (at: number): void => {
    for (let top = open.at(-1); top !== undefined && top.end <= at; top = open.at(-1)) {
      open.pop();
      mark(top.end);
    }
  };
  for (const each of [...intervals].sort((a, b) => a.start - b.start || b.end - a.end)) {
    closeUpTo(each.start);
    onParent?.(each, open.at(-1));
    open.push(each);
    mark(each.start);
  }
  closeUpTo(Number.POSITIVE_INFINITY);

  return (at) => {
    // The last mark at or before `at` says what holds it.
    let low = 0;
    let high = froms.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((froms[middle] as number) <= at) low = middle + 1;
      else high = middle;
    }
    return holders[low - 1];
  };
}

/** What a name was bound to: members of a module, by the specifier as written. */
export interface Target {
  readonly specifier: string;
  readonly members: readonly string[];
  /** The load that gave it is one whose failure the file takes, so that its uses may not be reached. */
  readonly caught?: boolean;
}

export interface Bindings {
  /** What `name` means at `at`: its target, null for any other name the file declares, undefined where it declares none. */
  resolve(name: string, at: Span): Target | null | undefined;
  /** The declaration that `name` means at `at`, one object for each, or undefined where the file declares none. */
  declarationOf(name: string, at: Span): object | undefined;
  /** That declaration, where the name is declared once and given no other value, else undefined. */
  unchanged(name: string, at: Span): object | undefined;
  /** Say that the file gives the global `name` a value. */
  own(name: string): void;
  /** Whether the file gives the global `name` a value. */
  owns(name: string): boolean;
  /** Say that the declaration whose name stands at `name` means `target`. */
  bind(name: Span, target: Target): void;
}

interface Binding {
  target: Target | null;
  /** Declared again, or given another value. */
  changed: boolean;
}

interface Scope extends Interval {
  /** Where a `var` and a parameter belong. */
  readonly fn: boolean;
  parent: Scope | undefined;
  readonly names: Map<string, Binding>;
  /** What a name means from here, once looked up. */
  readonly known: Map<string, Binding | undefined>;
}

type PatternKind = 'lexical' | 'var' | 'param' | 'assign';
const PATTERN_KINDS: readonly PatternKind[] = ['lexical', 'var', 'param', 'assign'];

const scopeOf = (start: number, end: number, fn: boolean): Scope => ({ start, end, fn, parent: undefined, names: new Map(), known: new Map() });

const unquote = (text: string): string => (/^(['"]).*\1$/s.test(text) ? text.slice(1, -1) : text);

export function bindingsOf(captures: readonly Capture[], spend: Spend): Bindings {
  const matches = matchesOf(captures);
  const root = scopeOf(0, Number.POSITIVE_INFINITY, true);
  const scopes = new Map<string, Scope>();
  const patterns: (Interval & { readonly kind: PatternKind })[] = [];
  const leaves: Capture[] = [];

  for (const match of matches) {
    const block = match.get('scope.block');
    const fn = match.get('scope.function');
    const scope = block ?? fn;
    if (scope !== undefined) {
      // A namespace body is matched both as a block and as a function's: the second says more.
      const node = nodeOf(scope.span);
      if (fn !== undefined || !scopes.has(node)) {
        const { start, end } = intervalOf(scope.span);
        scopes.set(node, scopeOf(start, end, fn !== undefined));
      }
    }
    for (const kind of PATTERN_KINDS) {
      const pattern = match.get(`${kind}.pattern`);
      if (pattern !== undefined) patterns.push({ kind, ...intervalOf(pattern.span) });
    }
    const leaf = match.get('leaf.name');
    if (leaf !== undefined) leaves.push(leaf);
  }

  const all = [...scopes.values()];
  const scopeAt = innermost(all, (scope, parent) => {
    scope.parent = parent ?? root;
  });
  const patternAt = innermost(patterns);
  const at = (span: Span): Scope => scopeAt(position(span.startLine, span.startColumn)) ?? root;

  /** Declarations by where their name stands. */
  const declared = new Map<string, Binding>();
  function declare(name: string, stands: Span, scope: Scope): void {
    let binding = scope.names.get(name);
    if (binding === undefined) {
      binding = { target: null, changed: false };
      scope.names.set(name, binding);
    } else {
      binding.changed = true;
    }
    declared.set(nodeOf(stands), binding);
  }

  for (const match of matches) {
    const name = match.get('declare.name');
    if (name !== undefined) {
      const { span } = match.get('declare.node') as Capture;
      const { start, end } = intervalOf(span);
      // The name belongs to the scope around the declaration, not to the declaration's own.
      let scope = at(span);
      while (scope.parent !== undefined && scope.start === start && scope.end <= end) scope = scope.parent;
      declare(name.text, name.span, scope);
    }
    const self = match.get('self.name');
    if (self !== undefined) declare(self.text, self.span, at((match.get('self.node') as Capture).span));
    const imported = match.get('import.default') ?? match.get('import.namespace') ?? match.get('import.alias') ?? match.get('import.name') ?? match.get('equals.local');
    if (imported !== undefined) declare(unquote(imported.text), imported.span, at(imported.span));
  }

  const assigned: Capture[] = [];
  for (const leaf of leaves) {
    const kind = patternAt(position(leaf.span.startLine, leaf.span.startColumn))?.kind;
    if (kind === undefined) continue;
    if (kind === 'assign') {
      assigned.push(leaf);
      continue;
    }
    let scope = at(leaf.span);
    if (kind !== 'lexical') while (!scope.fn && scope.parent !== undefined) scope = scope.parent;
    declare(leaf.text, leaf.span, scope);
  }

  function lookup(name: string, from: Scope): Binding | undefined {
    const passed: Scope[] = [];
    let found: Binding | undefined;
    for (let scope: Scope | undefined = from; scope !== undefined; scope = scope.parent) {
      found = scope.names.get(name);
      if (found !== undefined) break;
      if (scope.known.has(name)) {
        found = scope.known.get(name);
        break;
      }
      passed.push(scope);
    }
    // Remembered on the way, so that deep nesting is walked once for a name.
    spend(passed.length * ENTRY_WORK);
    for (const scope of passed) scope.known.set(name, found);
    return found;
  }

  /** The globals the file gives a value by their names. */
  const owned = new Set<string>();

  // Every declaration stands now, so an assignment changes the one it names.
  for (const leaf of assigned) {
    const binding = lookup(leaf.text, at(leaf.span));
    if (binding !== undefined) binding.changed = true;
    else owned.add(leaf.text);
  }

  return {
    resolve(name, stands) {
      const binding = lookup(name, at(stands));
      if (binding === undefined) return undefined;
      return binding.changed ? null : binding.target;
    },
    declarationOf: (name, stands) => lookup(name, at(stands)),
    unchanged(name, stands) {
      const binding = lookup(name, at(stands));
      return binding === undefined || binding.changed ? undefined : binding;
    },
    own: (name) => void owned.add(name),
    owns: (name) => owned.has(name),
    bind(name, target) {
      const binding = declared.get(nodeOf(name));
      if (binding !== undefined) binding.target = target;
    },
  };
}
