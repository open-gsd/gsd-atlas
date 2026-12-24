/**
 * Which APIs a file's text uses, as far as the text alone proves it (RULE-05, D-01). Every module is read, Node's and any
 * other: an import, a re-export, a `require`, an awaited import with a literal name, a member of a name those bind while
 * nothing shadows it, and a global the environment has that the file declares nowhere. A member of `import.meta` is one of
 * a global of that name. Making an instance of a class is a use beside the use of the class. A computed member, a name handed on and a method on a value of unknown type give nothing: a member
 * is never matched by its name alone.
 *
 * Code that does not parse is `unchecked`, and what could be read of it still comes back, with the uses that stand in
 * broken code marked.
 *
 * The grammars are those of the language modules the caller names, which are Atlas's own built-in ones: a repository or
 * an npm module must not decide a block. They are loaded with the Rulebook's own queries, and the engine checks each
 * grammar's recorded hash. Nothing is started, and only the text given is parsed.
 */
import path from 'node:path';

import type { Span } from '../../facts/index.ts';
import { GRAMMAR_LIMITS } from '../../grammar-engine/index.ts';
import type { Capture, GrammarEngine, GrammarRunResult, LoadedGrammar } from '../../grammar-engine/index.ts';
import { readManifest, readModuleInputs } from '../../lang/index.ts';
import { bindingsOf, innermost, intervalOf, nodeOf, position } from './bindings.ts';
import type { Bindings, Interval } from './bindings.ts';
import { conditionsOf, guardOf } from './guards.ts';
import type { Expressions, Guard } from './guards.ts';
import { apiKey, moduleOfKey } from './key.ts';
import { matchesOf, USE_QUERIES } from './queries.ts';
import type { Match, UseQueries } from './queries.ts';
import { workBound } from './work.ts';
import type { Spend } from './work.ts';

/** A declaration file holds types only, so nothing in it is a use. */
const DECLARATION_FILE = /\.d\.[cm]?ts$/i;

/** The largest text that is read, in UTF-8 bytes. */
export const USE_MAX_BYTES = GRAMMAR_LIMITS.sourceBytes;

/**
 * Names that are no use of an API by themselves: the two names of the global object, the loader, and `process`, whose
 * members are those of `node:process`.
 */
const NOT_A_USE = new Set(['globalThis', 'global', 'require', 'process']);

/** The one name of a global that is no identifier. Its members are uses as those of a global are (D-54, D-56). */
const IMPORT_META = 'import.meta';

/**
 * `deferred_import`: a literal `import()` that no `await` stands directly before, such as one behind `.then` or in a
 * function that is called later. It loads the module and says nothing of its members.
 *
 * `construct`: an instance is made of a class of Node's or of a global, by `new X()`, or by `X()` where the last name of
 * `X` starts with a capital letter. Its key is that of the class with `.new` behind it. `X.from()`, `instanceof X`,
 * `extends X` and a type make none.
 */
export type UseForm =
  | 'named_import'
  | 'reexport'
  | 'module_import'
  | 'member'
  | 'require'
  | 'dynamic_import'
  | 'deferred_import'
  | 'global'
  | 'construct';

export interface ApiUse {
  /** `node:<module>[#<member>]` for Node's, `<specifier>[#<name>]` for any other module. */
  readonly key: string;
  readonly form: UseForm;
  readonly span: Span;
  /** How the code writes the API, `ns.member` or a name. Null where the code gives it no name. */
  readonly expression: string | null;
  /** The use stands in code that does not parse, so it is advice at most. */
  readonly in_error: boolean;
  /** An `import` or `export … from` statement, resolved before any code runs. */
  readonly static_import: boolean;
  /** What protects the use from a Node that lacks the API, or null. A guard excuses nothing but a missing API. */
  readonly guard: Guard | null;
  /** The module a part was taken through, when the key is of that part: `require('x').part.y`, or `x.part.y` of a name bound to `x`. */
  readonly loaded?: string;
}

/** Why a text could not be read. Each is a reason the judge may give for an unchecked rule. */
export type UnanalysedReason = 'language_not_supported' | 'parse_failed' | 'file_too_large';

/** `uses` beside a reason: what could still be read of a text that does not parse. */
export type Analysis = { readonly uses: readonly ApiUse[] } | { readonly unchecked: UnanalysedReason; readonly uses?: readonly ApiUse[] };

export interface AnalyseInput {
  /** The file's path, for its extension. */
  readonly path: string;
  readonly content: string;
  /** Whether a specifier, as written, names a module of Node. */
  isNodeModule(specifier: string): boolean;
  /** Whether the environment has a global of this name. Absent: no global is read. */
  isGlobal?(name: string): boolean;
}

/** What the caller knows about the environment. */
type Environment = Pick<AnalyseInput, 'isNodeModule' | 'isGlobal'> & { readonly spend: Spend };

export interface UseAnalyser {
  /** Never rejects: what cannot be read is `unchecked`. */
  analyse(input: AnalyseInput): Promise<Analysis>;
  /** Release the grammars this analyser loaded. */
  dispose(): Promise<void>;
}

/** The text of a string literal without its quotes. A longer literal than a capture keeps is empty. */
const unquote = (text: string): string => (/^(['"]).*\1$/s.test(text) ? text.slice(1, -1) : text);

const at = (capture: Capture): string => nodeOf(capture.span);

/** Where a node ends. A member ends with its property, or with the bracket after its index. */
const endOf = ({ span }: Capture): string => `${String(span.endLine)}:${String(span.endColumn)}`;

/** A `require` or an awaited `import()` with a literal name. */
interface Load {
  readonly specifier: string;
  readonly form: 'require' | 'dynamic_import';
  readonly span: Span;
}

interface Member {
  readonly object: string;
  readonly name: string;
  readonly span: Span;
}

/** One property an object pattern takes by a literal name. */
interface Entry {
  readonly name: string;
  readonly value: string;
  /** The local name it binds, when it binds one, and where that name stands. */
  readonly local: Capture | null;
  readonly span: Span;
}

/** An expression that an instance is made of, by where it stands without its wrappers. */
interface Made {
  readonly node: string;
  readonly span: Span;
}

/** What the matches say about the expressions of one file. */
interface Syntax {
  readonly loads: Map<string, Load>;
  /** The literal `import()` calls that no `await` takes. They give no name a meaning. */
  readonly deferred: readonly { readonly specifier: string; readonly span: Span }[];
  readonly members: ReadonlyMap<string, Member>;
  /** Where `import.meta` stands. */
  readonly metas: ReadonlySet<string>;
  /** What is made an instance of, by `new` or by a call of a name that starts with a capital letter. */
  readonly made: readonly Made[];
  /** Every plain name read or written, by where it stands. */
  readonly names: ReadonlyMap<string, Capture>;
  /** In the order they stand in the file. */
  readonly declarators: readonly { readonly name: Capture; readonly value: string }[];
  readonly patterns: ReadonlyMap<string, readonly Entry[]>;
  /** The nodes that are given a value by `=`, and the names of small-letter tags: none of them is read as a global. */
  readonly unread: ReadonlySet<string>;
  /** The node inside the wrappers that leave its value what it was. */
  unwrap(node: string): string;
  /** Whether a node stands where no name is a use: in a type, an import, an export list or a closing tag. */
  ignored(span: Span): boolean;
  /** Whether a node touches code that does not parse. */
  broken(span: Span): boolean;
}

/** Whether a part of the file touches one of `intervals`. */
function touching(intervals: readonly Interval[]): (span: Span) => boolean {
  const merged: { start: number; end: number }[] = [];
  for (const { start, end } of [...intervals].sort((a, b) => a.start - b.start)) {
    const last = merged.at(-1);
    if (last !== undefined && start <= last.end) last.end = Math.max(last.end, end);
    else merged.push({ start, end });
  }
  return (span) => {
    const { start, end } = intervalOf(span);
    // The first one that does not end before the part begins.
    let low = 0;
    let high = merged.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((merged[middle] as Interval).end < start) low = middle + 1;
      else high = middle;
    }
    const found = merged[low];
    return found !== undefined && found.start <= end;
  };
}

function syntaxOf(matches: readonly Match[]): Syntax {
  const wraps = new Map<string, string>();
  const defaults = new Map<string, Capture>();
  const members = new Map<string, Member>();
  const objects: { readonly member: Capture; readonly object: Capture }[] = [];
  /** The literal names that end a member, by where the member ends. */
  const ending = new Map<string, string>();
  const names = new Map<string, Capture>();
  const metas = new Set<string>();
  const classes: { readonly capture: Capture; readonly called: boolean }[] = [];
  const loads = new Map<string, Load>();
  const dynamics = new Map<string, { readonly specifier: string; readonly span: Span }>();
  const awaits: { readonly node: Capture; readonly inner: string }[] = [];
  const declarators: { name: Capture; value: string }[] = [];
  const entries: { readonly pattern: string; readonly name: string; readonly value: Capture }[] = [];
  const regions: Interval[] = [];
  const unread = new Set<string>();
  const errors: Interval[] = [];

  const unwrap =(node: string): string => {
    let current = node;
    for (let inner = wraps.get(current); inner !== undefined; inner = wraps.get(current)) current = inner;
    return current;
  };

  for (const match of matches) {
    const member = match.get('member.node');
    if (member !== undefined) {
      objects.push({ member, object: match.get('member.object') as Capture });
      continue;
    }
    const property = match.get('property.name');
    if (property !== undefined) {
      ending.set(endOf(property), property.text);
      continue;
    }
    const index = match.get('index.string');
    if (index !== undefined) {
      ending.set(endOf(match.get('index.close') as Capture), unquote(index.text));
      continue;
    }
    const plain = match.get('name.node');
    if (plain !== undefined) {
      names.set(at(plain), plain);
      continue;
    }
    const meta = match.get('meta.node');
    if (meta !== undefined) {
      // `new.target` is a meta property too, and is no API.
      if (meta.text === IMPORT_META) metas.add(at(meta));
      continue;
    }
    const constructed = match.get('made.class');
    const called = match.get('called.class');
    if (constructed !== undefined || called !== undefined) {
      classes.push({ capture: (constructed ?? called) as Capture, called: called !== undefined });
      continue;
    }
    const call = match.get('require.call');
    if (call !== undefined) {
      const specifier = unquote((match.get('require.source') as Capture).text);
      if (specifier !== '') loads.set(at(call), { specifier, form: 'require', span: call.span });
      continue;
    }
    const dynamic = match.get('dynamic.call');
    if (dynamic !== undefined) {
      dynamics.set(at(dynamic), { specifier: unquote((match.get('dynamic.source') as Capture).text), span: dynamic.span });
      continue;
    }
    const awaited = match.get('await.node');
    if (awaited !== undefined) {
      awaits.push({ node: awaited, inner: at(match.get('await.inner') as Capture) });
      continue;
    }
    const wrap = match.get('wrap.node');
    if (wrap !== undefined) {
      const inner = match.get('wrap.inner') as Capture;
      // A comment beside the value is a named node too.
      if (!inner.text.startsWith('/*') && !inner.text.startsWith('//')) wraps.set(at(wrap), at(inner));
      continue;
    }
    const value = match.get('declarator.value');
    if (value !== undefined) {
      declarators.push({ name: match.get('declarator.name') as Capture, value: at(value) });
      continue;
    }
    const pattern = match.get('entry.pattern');
    if (pattern !== undefined) {
      const shorthand = match.get('entry.name');
      const key = shorthand ?? (match.get('entry.key') as Capture);
      // `[name]:` is computed, so it proves no property.
      if (key.text !== '' && !key.text.startsWith('[')) {
        entries.push({ pattern: at(pattern), name: unquote(key.text), value: shorthand ?? (match.get('entry.value') as Capture) });
      }
      continue;
    }
    const defaulted = match.get('default.node');
    if (defaulted !== undefined) {
      defaults.set(at(defaulted), match.get('default.left') as Capture);
      continue;
    }
    const region = match.get('ignored.type') ?? match.get('ignored.jsx') ?? match.get('ignored.names');
    if (region !== undefined) {
      regions.push(intervalOf(region.span));
      continue;
    }
    const written = match.get('written.node');
    if (written !== undefined) {
      unread.add(at(written));
      continue;
    }
    const tag = match.get('tag.name');
    if (tag !== undefined) {
      if (/^\p{Ll}/u.test(tag.text)) unread.add(at(tag));
      continue;
    }
    const error = match.get('error.node');
    if (error !== undefined) errors.push(intervalOf(error.span));
  }

  // A computed member ends with no literal name, so it is none that can be followed.
  for (const { member, object } of objects) {
    const name = ending.get(endOf(member));
    if (name !== undefined && name !== '') members.set(at(member), { object: at(object), name, span: member.span });
  }

  // A name or a member is all that can be followed. A call makes an instance only of what is named like a class.
  const made: Made[] = [];
  for (const { capture, called } of classes) {
    const node = unwrap(at(capture));
    const member = members.get(node);
    const name = names.get(node);
    const last = member?.name ?? name?.text;
    const span = member?.span ?? name?.span;
    if (last === undefined || span === undefined || (called && !/^\p{Lu}/u.test(last))) continue;
    made.push({ node, span });
  }

  const taken = new Set<string>();
  for (const { node, inner } of awaits) {
    const call = unwrap(inner);
    const specifier = dynamics.get(call)?.specifier;
    if (specifier === undefined || specifier === '') continue;
    taken.add(call);
    loads.set(at(node), { specifier, form: 'dynamic_import', span: node.span });
  }
  const deferred = [...dynamics].filter(([call, { specifier }]) => specifier !== '' && !taken.has(call)).map(([, load]) => load);

  const patterns = new Map<string, Entry[]>();
  for (const { pattern, name, value } of entries) {
    const bound = defaults.get(at(value)) ?? value;
    const local = /^[{[]/.test(bound.text) || bound.text === '' ? null : bound;
    const list = patterns.get(pattern) ?? [];
    patterns.set(pattern, list);
    list.push({ name, value: at(bound), local, span: value.span });
  }

  declarators.sort((a, b) => a.name.span.startLine - b.name.span.startLine || a.name.span.startColumn - b.name.span.startColumn);
  const region = innermost(regions);
  const ignored = (span: Span): boolean => region(position(span.startLine, span.startColumn)) !== undefined;

  return { loads, deferred, members, metas, made, names, declarators, patterns, unread, unwrap, ignored, broken: touching(errors) };
}

/** What an expression reads: the members it takes, and of what. */
function referent(syntax: Syntax, node: string): { readonly root: string; readonly members: readonly string[] } {
  const members: string[] = [];
  let current = syntax.unwrap(node);
  for (let member = syntax.members.get(current); member !== undefined; member = syntax.members.get(current)) {
    members.push(member.name);
    current = syntax.unwrap(member.object);
  }
  return { root: current, members: members.reverse() };
}

/** Every name a pattern takes, however deep, as the path from what is taken apart. */
function takenBy(syntax: Syntax, pattern: string, from: readonly string[], spend: Spend): { readonly path: readonly string[]; readonly entry: Entry }[] {
  const taken: { path: readonly string[]; entry: Entry }[] = [];
  const open = [{ pattern, from }];
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    for (const entry of syntax.patterns.get(next.pattern) ?? []) {
      // Each entry copies the path that leads to it.
      spend(next.from.length + 1);
      const names = [...next.from, entry.name];
      if (syntax.patterns.has(entry.value)) open.push({ pattern: entry.value, from: names });
      else taken.push({ path: names, entry });
    }
  }
  return taken;
}

type Found = Omit<ApiUse, 'in_error' | 'static_import' | 'guard'> & { readonly static_import?: boolean };

/** The uses of the `import` and `export … from` statements. What an import binds is told to `bindings`. */
function statementUses(matches: readonly Match[], bindings: Bindings, isNodeModule: AnalyseInput['isNodeModule']): Found[] {
  const typed = new Set<string>();
  for (const match of matches) {
    const node = match.get('type.import') ?? match.get('type.export') ?? match.get('type.specifier');
    if (node !== undefined) typed.add(at(node));
  }

  const uses: Found[] = [];
  /** Statements that bind a name, and those that may bind none. */
  const bound = new Set<string>();
  const bare = new Map<string, { readonly specifier: string; readonly form: 'module_import' | 'reexport'; readonly span: Span }>();
  for (const match of matches) {
    const statement = match.get('import.statement') ?? match.get('export.statement');
    if (statement === undefined) continue;
    const node = at(statement);
    const exported = match.has('export.statement');
    const source = unquote((match.get(exported ? 'export.source' : 'import.source') as Capture).text);
    if (source === '' || typed.has(node)) continue;

    const whole = match.get('import.default') ?? match.get('import.namespace');
    const specifier = match.get('import.specifier') ?? match.get('export.specifier');
    if (whole !== undefined) {
      bound.add(node);
      bindings.bind(whole.span, { specifier: source, members: [] });
      uses.push({ key: apiKey(source, [], isNodeModule), form: 'module_import', span: statement.span, expression: whole.text, static_import: true });
    } else if (specifier !== undefined) {
      bound.add(node);
      if (typed.has(at(specifier))) continue;
      const name = unquote((match.get(exported ? 'export.name' : 'import.name') as Capture).text);
      const local = exported ? undefined : (match.get('import.alias') ?? match.get('import.name'));
      if (local !== undefined) bindings.bind(local.span, { specifier: source, members: [name] });
      uses.push({
        key: apiKey(source, [name], isNodeModule),
        form: exported ? 'reexport' : name === 'default' ? 'module_import' : 'named_import',
        span: specifier.span,
        expression: local === undefined ? null : unquote(local.text),
        static_import: true,
      });
    } else {
      bare.set(node, { specifier: source, form: exported ? 'reexport' : 'module_import', span: statement.span });
    }
  }
  for (const [node, { specifier, form, span }] of bare) {
    if (!bound.has(node)) uses.push({ key: apiKey(specifier, [], isNodeModule), form, span, expression: null, static_import: true });
  }

  for (const match of matches) {
    const statement = match.get('equals.statement');
    if (statement === undefined || typed.has(at(statement))) continue;
    const source = unquote((match.get('equals.source') as Capture).text);
    const local = match.get('equals.local') as Capture;
    if (source === '') continue;
    bindings.bind(local.span, { specifier: source, members: [] });
    uses.push({ key: apiKey(source, [], isNodeModule), form: 'require', span: statement.span, expression: local.text });
  }
  return uses;
}

/** One key that an expression names, and how it uses it. */
interface Named {
  readonly key: string;
  readonly form: UseForm;
  readonly loaded?: string;
}

/** What the root of an expression stands for: a load, a name that was bound to a module, `import.meta`, or a global. */
interface Source {
  /** The load and its node, when the root is one. Only a load gives the name it is assigned to a meaning. */
  readonly load: (Load & { readonly node: string }) | null;
  /** The name, when the root is one. */
  readonly name: string | null;
  /** The root is the global object itself. */
  readonly globalObject: boolean;
  /** What taking `members` of it uses. */
  keys(members: readonly string[]): readonly Named[];
}

/** The members of a global, by name: the global itself is a use already, where its name stands. */
function membersOfGlobal(name: string, members: readonly string[]): Named[] {
  return members.length === 0 ? [] : [{ key: `global#${name}.${members.join('.')}`, form: 'member' }];
}

function sourceOf(syntax: Syntax, bindings: Bindings, root: string, environment: Environment): Source | undefined {
  const { isNodeModule, isGlobal, spend } = environment;
  const module =
    (specifier: string, base: readonly string[], form: UseForm) =>
    (members: readonly string[]): readonly Named[] => {
      const key = apiKey(specifier, [...base, ...members], isNodeModule);
      // A bound name's members are copied into every key of it.
      spend(key.length);
      return [{ key, form }];
    };
  // A key of a part names another module than the one the code takes it through.
  const through =
    (specifier: string, keys: (members: readonly string[]) => readonly Named[]) =>
    (members: readonly string[]): readonly Named[] => {
      const whole = apiKey(specifier, [], isNodeModule);
      return keys(members).map((each) => (moduleOfKey(each.key) === whole ? each : { ...each, loaded: whole }));
    };
  const load = syntax.loads.get(root);
  if (load !== undefined) {
    return { load: { ...load, node: root }, name: null, globalObject: false, keys: through(load.specifier, module(load.specifier, [], load.form)) };
  }

  // Nothing can shadow it, so no binding is looked up.
  if (syntax.metas.has(root)) {
    if (isGlobal?.(IMPORT_META) !== true) return undefined;
    return { load: null, name: IMPORT_META, globalObject: false, keys: (members) => membersOfGlobal(IMPORT_META, members) };
  }

  const written = syntax.names.get(root);
  if (written === undefined) return undefined;
  const name = written.text;
  const named = { load: null, name, globalObject: false };
  const target = bindings.resolve(name, written.span);
  if (target === null) return undefined;
  if (target !== undefined) return { ...named, keys: through(target.specifier, module(target.specifier, target.members, 'member')) };

  const ofProcess = (members: readonly string[]): readonly Named[] =>
    members.length > 0 && isNodeModule('node:process') ? module('node:process', [], 'global')(members) : [];
  if (name === 'process') return { ...named, keys: ofProcess };
  if (name === 'globalThis' || name === 'global') {
    return {
      ...named,
      globalObject: true,
      keys([first, ...rest]) {
        if (first === 'process') return ofProcess(rest);
        if (first === undefined || isGlobal?.(first) !== true) return [];
        return [{ key: `global#${first}`, form: 'global' }, ...membersOfGlobal(first, rest)];
      },
    };
  }
  return isGlobal?.(name) === true ? { ...named, keys: (members) => membersOfGlobal(name, members) } : undefined;
}

/** The globals that stand by their own name. */
function globalUses(syntax: Syntax, bindings: Bindings, isGlobal: NonNullable<AnalyseInput['isGlobal']>): Found[] {
  const uses: Found[] = [];
  for (const [node, { text, span }] of syntax.names) {
    if (NOT_A_USE.has(text) || !isGlobal(text) || syntax.unread.has(node) || syntax.ignored(span)) continue;
    // Declared anywhere around it, the name is the file's own.
    if (bindings.resolve(text, span) === undefined) uses.push({ key: `global#${text}`, form: 'global', span, expression: text });
  }
  return uses;
}

/** The uses of what `require` and `import()` load, and of the members of every bound or global name. */
function expressionUses(syntax: Syntax, bindings: Bindings, environment: Environment): Found[] {
  // A `require` the file declares itself is not the loader.
  for (const [node, load] of syntax.loads) {
    if (load.form === 'require' && bindings.resolve('require', load.span) !== undefined) syntax.loads.delete(node);
  }

  const uses: Found[] = [];
  /** Loads that a member or a pattern reads from: the module as a whole is not what they use. */
  const read = new Set<string>();
  /** Member chains a pattern takes apart, which therefore are not uses of their own. */
  const apart = new Set<string>();
  /** The name a load is given. */
  const named = new Map<string, string>();

  for (const { name, value } of syntax.declarators) {
    const pattern = at(name);
    const { root, members } = referent(syntax, value);
    const source = sourceOf(syntax, bindings, root, environment);
    if (source === undefined) continue;
    const { load } = source;
    if (!syntax.patterns.has(pattern)) {
      // A load gives its name a meaning. Another name for a bound one does not.
      if (load !== null && !/^[{[]/.test(name.text) && name.text !== '') {
        bindings.bind(name.span, { specifier: load.specifier, members });
        if (members.length === 0) named.set(root, name.text);
      }
      continue;
    }
    const taken = takenBy(syntax, pattern, members, environment.spend);
    for (const { path: names, entry } of taken) {
      for (const each of source.keys(names)) uses.push({ ...each, span: entry.span, expression: entry.local?.text ?? null });
      if (load !== null && entry.local !== null) bindings.bind(entry.local.span, { specifier: load.specifier, members: names });
    }
    if (taken.length > 0) {
      if (load !== null) read.add(load.node);
      apart.add(syntax.unwrap(value));
    }
  }

  const inner = new Set<string>();
  for (const { object } of syntax.members.values()) inner.add(syntax.unwrap(object));
  for (const [node, member] of syntax.members) {
    // Only the outermost member of a chain names the API.
    if (inner.has(node) || syntax.ignored(member.span)) continue;
    const { root, members } = referent(syntax, node);
    const source = sourceOf(syntax, bindings, root, environment);
    if (source === undefined) continue;
    if (source.load !== null) read.add(source.load.node);
    // `globalThis.name = …` gives the global a value, which is no use of it.
    if (apart.has(node) || (source.globalObject && members.length === 1 && syntax.unread.has(node))) continue;
    const expression = source.name === null ? null : [source.name, ...members].join('.');
    for (const each of source.keys(members)) uses.push({ ...each, span: member.span, expression });
  }

  for (const [node, load] of syntax.loads) {
    if (!read.has(node)) {
      const key = apiKey(load.specifier, [], environment.isNodeModule);
      uses.push({ key, form: load.form, span: load.span, expression: named.get(node) ?? null });
    }
  }
  for (const { specifier, span } of syntax.deferred) {
    // `typeof import('x')` is a type, which loads nothing.
    if (!syntax.ignored(span)) uses.push({ key: apiKey(specifier, [], environment.isNodeModule), form: 'deferred_import', span, expression: null });
  }
  return uses;
}

/** The instances that are made of a class of Node's or of a global, resolved as the uses of expressions are. */
function constructUses(syntax: Syntax, bindings: Bindings, environment: Environment): Found[] {
  const uses: Found[] = [];
  for (const { node, span } of syntax.made) {
    if (syntax.ignored(span)) continue;
    const { root, members } = referent(syntax, node);
    const source = sourceOf(syntax, bindings, root, environment);
    const found = source?.keys([...members, 'new']).at(-1);
    if (source === undefined || found === undefined) continue;
    // A module of Node, or a part of one, is no class of it, and another package's classes have no facts.
    const global = found.key.startsWith('global#');
    if (!global && (!found.key.startsWith('node:') || found.key === `${moduleOfKey(found.key)}#new`)) continue;
    const expression = source.name === null ? null : [source.name, ...members].join('.');
    uses.push({ ...found, form: 'construct', span, expression });
  }
  return uses;
}

/** How an expression reads, for the tests of it: resolved as the uses are. */
function expressionsOf(syntax: Syntax, bindings: Bindings, environment: Environment): Expressions {
  return {
    unwrap: (node) => syntax.unwrap(node),
    apiOf(node, more = []) {
      const { root, members } = referent(syntax, node);
      const taken = [...members, ...more];
      const written = syntax.names.get(root);
      if (taken.length === 0 && written !== undefined && bindings.resolve(written.text, written.span) === undefined) {
        const global = !NOT_A_USE.has(written.text) && environment.isGlobal?.(written.text) === true;
        return global ? { key: `global#${written.text}`, bare: true } : undefined;
      }
      const key = sourceOf(syntax, bindings, root, environment)?.keys(taken).at(-1)?.key;
      return key === undefined ? undefined : { key, bare: false };
    },
    resolve: (name, place) => bindings.resolve(name, place),
    keyOf(specifier, members) {
      const key = apiKey(specifier, members, environment.isNodeModule);
      environment.spend(key.length);
      return key;
    },
    spend: environment.spend,
  };
}

const byPlace = (a: ApiUse, b: ApiUse): number => a.span.startLine - b.span.startLine || a.span.startColumn - b.span.startColumn;

function usesOf(captures: readonly Capture[], input: AnalyseInput): ApiUse[] {
  // Called, not spread: the two questions may be methods of the input.
  const environment: Environment = {
    isNodeModule: (specifier) => input.isNodeModule(specifier),
    ...(input.isGlobal === undefined ? {} : { isGlobal: input.isGlobal.bind(input) }),
    spend: workBound(),
  };
  const matches = matchesOf(captures);
  const bindings = bindingsOf(captures, environment.spend);
  const syntax = syntaxOf(matches);
  const found = statementUses(matches, bindings, environment.isNodeModule);
  // Before the members: a global stands before the member that is taken of it.
  if (environment.isGlobal !== undefined) found.push(...globalUses(syntax, bindings, environment.isGlobal));
  found.push(...expressionUses(syntax, bindings, environment));
  // After those: by now every load has given its names their meaning.
  found.push(...constructUses(syntax, bindings, environment));
  // Read last, when every load has given its names their meaning. A static import needs no test read for it.
  const conditions = found.every((use) => use.static_import === true) ? undefined : conditionsOf(matches, expressionsOf(syntax, bindings, environment));
  return found
    .map((use): ApiUse => {
      const full = { static_import: false, ...use, in_error: syntax.broken(use.span) };
      return { ...full, guard: conditions === undefined ? null : guardOf(full, conditions) };
    })
    .sort(byPlace);
}

export function createUseAnalyser(options: { readonly engine: GrammarEngine; readonly moduleDirs: readonly string[] }): UseAnalyser {
  interface Reader {
    readonly dir: string;
    readonly queries: UseQueries;
  }
  let claimed: ReadonlyMap<string, Reader> | undefined;
  /** Which module reads files of each extension, and with which queries. */
  function extensions(): ReadonlyMap<string, Reader> {
    if (claimed !== undefined) return claimed;
    const found = new Map<string, Reader>();
    for (const dir of options.moduleDirs) {
      const read = readManifest(dir);
      if (!read.ok) continue;
      const queries = read.manifest.name === 'typescript' ? USE_QUERIES.typescript : USE_QUERIES.javascript;
      for (const extension of read.manifest.extensions) found.set(extension.toLowerCase(), { dir, queries });
    }
    claimed = found;
    return found;
  }

  const loads = new Map<string, Promise<LoadedGrammar>>();
  async function load({ dir, queries }: Reader): Promise<LoadedGrammar> {
    const read = readModuleInputs(dir);
    if (!read.ok) throw new Error('module_unreadable');
    return options.engine.load({ ...read.input, queries });
  }
  function loaded(reader: Reader): Promise<LoadedGrammar> {
    let loading = loads.get(reader.dir);
    if (loading === undefined) {
      loading = load(reader);
      loads.set(reader.dir, loading);
      // A failed load is tried again by the next file.
      loading.catch(() => loads.delete(reader.dir));
    }
    return loading;
  }

  return {
    async analyse(input) {
      const reader = extensions().get(path.posix.extname(input.path).toLowerCase());
      if (reader === undefined) return { unchecked: 'language_not_supported' };
      if (Buffer.byteLength(input.content) > USE_MAX_BYTES) return { unchecked: 'file_too_large' };
      if (DECLARATION_FILE.test(input.path)) return { uses: [] };
      try {
        const run: GrammarRunResult = await (await loaded(reader)).run(input.content);
        const uses = usesOf(run.captures, input);
        // A text the parser had to guess at is not read through.
        return run.errorBytes > 0 || run.missingNodes > 0 ? { unchecked: 'parse_failed', uses } : { uses };
      } catch {
        // Over the parse deadline, the match limit or the bound on the work, or a grammar that does not load.
        return { unchecked: 'parse_failed' };
      }
    },

    async dispose() {
      const pending = [...loads.values()];
      loads.clear();
      for (const loading of pending) {
        try {
          await (await loading).dispose();
        } catch {
          // A grammar that never loaded has nothing to release.
        }
      }
    },
  };
}
