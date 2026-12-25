/**
 * Which APIs a file's text uses, as far as the text alone proves it (RULE-05, D-01). Every module is read, Node's and any
 * other: an import, a re-export, a `require`, also one that `createRequire` gives, an `import()` with a literal name,
 * awaited or taken by `.then`, a member of a name those bind while
 * nothing shadows it, and a global the environment has that the file declares nowhere. A member of `import.meta` is one of
 * a global of that name. Making an instance of a class is a use beside the use of the class. A computed member, a name handed on and a method on a value of unknown type give nothing: a member
 * is never matched by its name alone. A TypeScript file can name a type as it names a value, so an import that no value
 * of the file shows, and a name exported again from its module, are marked as ones that may be types.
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
import { bindingsOf, innermost, intervalOf, nodeOf, position, smallerPart } from './bindings.ts';
import type { Bindings, Interval, Target } from './bindings.ts';
import { conditionsOf, guardOf } from './guards.ts';
import type { Conditions, Expressions, Guard } from './guards.ts';
import { NODE_RUNTIME } from './node-runtime.ts';
import { apiKey, moduleOfKey } from './key.ts';
import { matchesOf, USE_QUERIES, waysOf } from './queries.ts';
import type { Language, Match, UseQueries, Ways } from './queries.ts';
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
 * `deferred_import`: a literal `import()` whose promise the file hands on, or takes in no way that shows the module, such
 * as one that a function gives back. It loads the module and says nothing of its members.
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
  /**
   * What the file compares the running version with, as ranges from the version each comparison names on; null where one
   * cannot be read (D-61). Absent where the file compares it with none, and on a static import, which no test reaches.
   */
  readonly versions?: readonly (string | null)[];
  /** The module a part was taken through, when the key is of that part: `require('x').part.y`, or `x.part.y` of a name bound to `x`. */
  readonly loaded?: string;
  /** What the member was taken of, the nearest first, when that is more than the module or the global itself. */
  readonly within?: readonly Holding[];
  /** A use of a global that the file also gives a value by its name, which may be another thing than the environment's. */
  readonly assigned?: true;
  /**
   * A name that a TypeScript file imports or exports again and does not show to be a value, so that it may be a type, which
   * loads nothing. Of a name without an entry, such a use is advice.
   */
  readonly maybe_type?: true;
  /** An import of a TypeScript file whose name types use and no value does, so that it is advice (D-57). */
  readonly type_only?: true;
  /**
   * Of an import of a whole module whose name the file uses only before literal members or in patterns that take literal
   * members: the keys of those members (D-58). Absent where something else is done with the name, or nothing is.
   */
  readonly members?: readonly string[];
}

/** What a member of a use was taken of: a shorter chain of its members. */
export interface Holding {
  readonly key: string;
  /** What protects this API, as `guard` of a use says. */
  readonly guard: Guard | null;
  /** The expression that reads it: the same for every use that one expression or pattern gives. */
  readonly read: string;
}

/** An API stands this far below its module or global at most, so what stands above a member is looked for no further. */
const MAX_HOLDINGS = 8;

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
type Environment = Pick<AnalyseInput, 'isNodeModule' | 'isGlobal'> & { readonly spend: Spend; readonly loading: boolean };

export interface UseAnalyser {
  /** Never rejects: what cannot be read is `unchecked`. */
  analyse(input: AnalyseInput): Promise<Analysis>;
  /** Release the grammars this analyser loaded. */
  dispose(): Promise<void>;
}

/** The text of a string literal without its quotes. A longer literal than a capture keeps is empty. */
const unquote = (text: string): string => (/^(['"`]).*\1$/s.test(text) ? text.slice(1, -1) : text);

/** A meta property may be written with space and comments around its dot. */
const BETWEEN = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|\s+/g;

const at = (capture: Capture): string => nodeOf(capture.span);

/** Where a node ends. A member ends with its property, or with the bracket after its index. */
const endOf = ({ span }: Capture): string => `${String(span.endLine)}:${String(span.endColumn)}`;

/** A `require` with a literal name, or what gives the module of an `import()` with one. */
interface Load {
  readonly specifier: string;
  readonly form: 'require' | 'dynamic_import';
  readonly span: Span;
  /** What a `require` calls: the load is one only where that is a loader. */
  readonly callee?: string;
  /** A `.catch` on the way to the module takes a failure of the load. */
  readonly caught?: boolean;
}

/** A name or a pattern and the value that it is given. */
interface Declarator {
  readonly name: Capture;
  readonly value: Capture;
}

/** The order in which declarations stand. */
const byName = (a: Declarator, b: Declarator): number => a.name.span.startLine - b.name.span.startLine || a.name.span.startColumn - b.name.span.startColumn;

/** An `import()` with a literal name, by its call. */
interface Dynamic {
  readonly specifier: string;
  readonly span: Span;
}

/** `.then`, `.catch` or `.finally` of something. `span` is that of the member, which begins where `object` does. */
interface Chain {
  readonly object: string;
  readonly name: string;
  readonly span: Span;
}

/** The list that a combinator of `Promise` is given. */
interface List {
  readonly kind: 'all' | 'allSettled' | 'any';
  readonly of: Capture;
  readonly elements: Capture[];
}

interface Member {
  readonly object: string;
  readonly name: string;
  readonly span: Span;
  /** It is taken with `?.`. */
  readonly optional: boolean;
}

/** One property an object pattern takes by a literal name. */
interface Entry {
  readonly name: string;
  readonly value: string;
  /** The local name it binds, when it binds one, and where that name stands. */
  readonly local: Capture | null;
  readonly span: Span;
  /** A default takes the place of the property where it is missing. */
  readonly defaulted: boolean;
}

/** An expression that an instance is made of, by where it stands without its wrappers. */
interface Made {
  readonly node: string;
  readonly span: Span;
}

/** What the matches say about the expressions of one file. */
interface Syntax {
  readonly loads: Map<string, Load>;
  /** The literal `import()` calls, and every `await` with what it waits for. */
  readonly dynamics: ReadonlyMap<string, Dynamic>;
  readonly awaits: readonly { readonly node: Capture; readonly inner: string }[];
  /** What each call calls, by the call. */
  readonly calls: ReadonlyMap<string, string>;
  readonly chains: ReadonlyMap<string, Chain>;
  /** The first parameter of a function that is written where `.then` takes one, and its second argument, by the call. */
  readonly thenParams: ReadonlyMap<string, Capture>;
  readonly seconds: ReadonlyMap<string, Capture>;
  /** The lists that `Promise.all`, `allSettled` and `any` are given, by the call. */
  readonly lists: ReadonlyMap<string, List>;
  /** Where what stands after `typeof` or `<` begins: an `import()` there is a type. */
  readonly leads: ReadonlySet<number>;
  /** What each array pattern holds, and its commas, which say at which position. */
  readonly slots: ReadonlyMap<string, { readonly elements: Capture[]; readonly commas: number[] }>;
  /** The names that their declaration exports. */
  readonly exported: ReadonlySet<string>;
  /** The declarations of the names that hold what `createRequire` gives, noted as they are read. */
  readonly loaders: Set<object>;
  readonly members: ReadonlyMap<string, Member>;
  /** Where `import.meta` stands. */
  readonly metas: ReadonlySet<string>;
  /** What is made an instance of, by `new` or by a call of a name that starts with a capital letter. */
  readonly made: readonly Made[];
  /** Every plain name read or written, by where it stands. */
  readonly names: ReadonlyMap<string, Capture>;
  /** In the order they stand in the file. */
  readonly declarators: Declarator[];
  readonly patterns: ReadonlyMap<string, readonly Entry[]>;
  /** The nodes that are given a value by `=`, and the names of small-letter tags: none of them is read as a global. */
  readonly unread: ReadonlySet<string>;
  /** The nodes that are given a value and not read for it, without their wrappers. */
  readonly written: ReadonlySet<string>;
  /** The nodes that `??=`, `||=` or `&&=` read to test them. */
  readonly tested: ReadonlySet<string>;
  /** The names that are given on as they stand, by `export default`, `export =` or `import x =`. */
  readonly handedOn: ReadonlySet<string>;
  /** The patterns that take more than the names they show: with a rest, or with a computed name. */
  readonly open: ReadonlySet<string>;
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

/** What calls are given: each by where it ends, which is where the call ends. */
interface Given {
  readonly literals: { readonly end: string; readonly specifier: string }[];
  readonly lists: Map<string, Capture[]>;
  /** What stands after the first comma. */
  readonly seconds: Map<string, Capture>;
  /** The first parameter of a function that is given first. */
  readonly params: Map<string, Capture>;
}

/** Notes what `match` says a call is given. False: it says nothing of that. */
function givenTo(given: Given, match: Match): boolean {
  const literal = match.get('given.arguments');
  if (literal !== undefined) {
    const specifier = unquote((match.get('given.source') as Capture).text);
    if (specifier !== '') given.literals.push({ end: endOf(literal), specifier });
    return true;
  }
  const list = match.get('list.arguments');
  if (list !== undefined) {
    const end = endOf(list);
    const elements = given.lists.get(end) ?? [];
    given.lists.set(end, elements);
    const element = match.get('list.element') as Capture;
    if (!/^\/[/*]/.test(element.text)) elements.push(element);
    return true;
  }
  const after = match.get('second.arguments');
  if (after !== undefined) {
    const end = endOf(after);
    const argument = match.get('second.argument') as Capture;
    const held = given.seconds.get(end);
    if (held === undefined || intervalOf(argument.span).start < intervalOf(held.span).start) given.seconds.set(end, argument);
    return true;
  }
  const first = match.get('first.arguments');
  if (first !== undefined) {
    given.params.set(endOf(first), match.get('first.param') as Capture);
    return true;
  }
  return false;
}

/**
 * `loading`: the file names `createRequire`, so that a call by another name than `require` may load. `typed`: the file is one
 * of TypeScript, where an `import()` may stand in a type.
 */
function syntaxOf(matches: readonly Match[], loading: boolean, typed: boolean): Syntax {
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
  const dynamics = new Map<string, Dynamic>();
  const calls = new Map<string, string>();
  /** Each call by where it ends, which is where what it is given ends. */
  const callEnds = new Map<string, { readonly node: string; readonly span: Span }>();
  /** What calls are given, by where that ends. */
  const given: Given = { literals: [], lists: new Map(), seconds: new Map(), params: new Map() };
  const chains = new Map<string, Chain>();
  const thenParams = new Map<string, Capture>();
  const seconds = new Map<string, Capture>();
  const lists = new Map<string, List>();
  const leads = new Set<number>();
  const slots = new Map<string, { readonly elements: Capture[]; readonly commas: number[] }>();
  const exported = new Set<string>();
  const awaits: { readonly node: Capture; readonly inner: string }[] = [];
  const declarators: { name: Capture; value: Capture }[] = [];
  /** Where each `?.` of a member starts. */
  const optionals: number[] = [];
  const destructured: (Interval & { readonly node: string })[] = [];
  /** What object patterns hold, by the node of the value. `from` is where each begins. */
  const entries = new Map<string, { readonly from: Span; readonly name: string; readonly value: Capture; readonly defaulted: boolean }>();
  /** Where stands what makes a pattern take more than the names it shows. */
  const more: Span[] = [];
  const regions: Interval[] = [];
  const unread = new Set<string>();
  const targets: string[] = [];
  const assigning: string[] = [];
  const errors: Interval[] = [];
  const handedOn = new Set<string>();
  const open = new Set<string>();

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
      // A template literal is a literal name only where nothing is put into it.
      if (!index.text.includes('${')) ending.set(endOf(match.get('index.close') as Capture), unquote(index.text));
      continue;
    }
    const optional = match.get('member.optional');
    if (optional !== undefined) {
      optionals.push(intervalOf(optional.span).start);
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
      if (meta.text.replace(BETWEEN, '') === IMPORT_META) metas.add(at(meta));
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
      if (specifier !== '') loads.set(at(call), { specifier, form: 'require', span: call.span, callee: at(match.get('require.name') as Capture) });
      continue;
    }
    const slot = match.get('slot.pattern');
    if (slot !== undefined) {
      const held = slots.get(at(slot)) ?? { elements: [], commas: [] };
      slots.set(at(slot), held);
      const comma = match.get('slot.comma');
      const element = match.get('slot.element');
      if (comma !== undefined) held.commas.push(intervalOf(comma.span).start);
      else if (element !== undefined && !/^\/[/*]/.test(element.text)) held.elements.push(element);
      continue;
    }
    const exporting = match.get('exported.name');
    if (exporting !== undefined) {
      exported.add(at(exporting));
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
      // A comment beside the value is a named node too. `unwrap` follows these links.
      if (!inner.text.startsWith('/*') && !inner.text.startsWith('//') && smallerPart(intervalOf(inner.span), intervalOf(wrap.span))) wraps.set(at(wrap), at(inner));
      continue;
    }
    const value = match.get('declarator.value');
    if (value !== undefined) {
      declarators.push({ name: match.get('declarator.name') as Capture, value });
      continue;
    }
    const object = match.get('destructured.node');
    if (object !== undefined) {
      destructured.push({ node: at(object), ...intervalOf(object.span) });
      continue;
    }
    const rest = match.get('open.rest');
    if (rest !== undefined) {
      more.push(rest.span);
      continue;
    }
    const shorthand = match.get('entry.name');
    const key = shorthand ?? match.get('entry.key');
    if (key !== undefined) {
      // `[name]:` is computed, so it proves no property.
      if (key.text !== '' && !key.text.startsWith('[')) {
        const value = shorthand ?? (match.get('entry.value') as Capture);
        const hasDefault = match.has('entry.defaulted');
        // A shorthand with a default is matched twice: the match that says so stands.
        if (hasDefault || !entries.has(at(value))) entries.set(at(value), { from: key.span, name: unquote(key.text), value, defaulted: hasDefault });
      } else {
        more.push(key.span);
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
    const lead = match.get('lead.type');
    if (lead !== undefined) {
      leads.add(intervalOf(lead.span).start);
      continue;
    }
    const written = match.get('written.node');
    if (written !== undefined) {
      unread.add(at(written));
      targets.push(at(written));
      continue;
    }
    // A member that a pattern or a loop assigns to.
    const target = match.get('target.node');
    if (target !== undefined) {
      targets.push(at(target));
      continue;
    }
    const handed = match.get('handed.name');
    if (handed !== undefined) {
      handedOn.add(at(handed));
      continue;
    }
    const assigns = match.get('tested.node');
    if (assigns !== undefined) {
      assigning.push(at(assigns));
      continue;
    }
    const tag = match.get('tag.name');
    if (tag !== undefined) {
      if (/^\p{Ll}/u.test(tag.text)) unread.add(at(tag));
      continue;
    }
    const error = match.get('error.node');
    if (error !== undefined) {
      errors.push(intervalOf(error.span));
      continue;
    }
    // What is asked only of a file that may load in a further way comes last: no other file pays for looking at it.
    const invoked = match.get('invoked.node');
    if (invoked !== undefined) {
      calls.set(at(invoked), at(match.get('invoked.callee') as Capture));
      callEnds.set(endOf(invoked), { node: at(invoked), span: invoked.span });
      continue;
    }
    if (givenTo(given, match)) continue;
  }

  optionals.sort((x, y) => x - y);
  /** Whether a member's own `?.` stands in it, after what it is taken of. */
  const takenOptionally = (member: Capture, object: Capture): boolean => {
    const { end } = intervalOf(object.span);
    let low = 0;
    let high = optionals.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((optionals[middle] as number) < end) low = middle + 1;
      else high = middle;
    }
    return (optionals[low] ?? Number.POSITIVE_INFINITY) < intervalOf(member.span).end;
  };
  // A computed member ends with no literal name, so it is none that can be followed.
  for (const { member, object } of objects) {
    const name = ending.get(endOf(member));
    // A chain of members, and of the calls that take a promise on, is walked from object to object.
    if (name === undefined || name === '' || !smallerPart(intervalOf(object.span), intervalOf(member.span))) continue;
    members.set(at(member), { object: at(object), name, span: member.span, optional: takenOptionally(member, object) });
  }

  // A promise has `then`, `catch`, `finally` and what every object has. Where another member is taken of the call itself,
  // the `import()` is in a type and loads nothing, also where the grammar reads the type arguments of a call as comparisons.
  for (const { object, name } of typed ? members.values() : []) {
    if (!/^(then|catch|finally)$/.test(name) && !Object.hasOwn(Object.prototype, name)) dynamics.delete(object);
  }

  // What takes a promise on is a call of one of three members.
  for (const [node, callee] of calls) {
    const member = members.get(unwrap(callee));
    if (member !== undefined && /^(then|catch|finally)$/.test(member.name)) chains.set(node, { object: member.object, name: member.name, span: member.span });
  }
  for (const [end, param] of given.params) {
    const call = callEnds.get(end);
    if (call !== undefined) thenParams.set(call.node, param);
  }
  for (const [end, argument] of given.seconds) {
    const call = callEnds.get(end);
    if (call !== undefined) seconds.set(call.node, argument);
  }
  for (const [end, elements] of given.lists) {
    const call = callEnds.get(end);
    const member = call === undefined ? undefined : members.get(unwrap(calls.get(call.node) as string));
    const of = member === undefined || !/^(all|allSettled|any)$/.test(member.name) ? undefined : names.get(unwrap(member.object));
    if (call !== undefined && member !== undefined && of?.text === 'Promise') lists.set(call.node, { kind: member.name as List['kind'], of, elements });
  }
  // A literal that another name than `require` is given loads where that name, or a call, is a loader.
  for (const { end, specifier } of loading ? given.literals : []) {
    const call = callEnds.get(end);
    if (call === undefined || loads.has(call.node)) continue;
    const callee = unwrap(calls.get(call.node) as string);
    if (names.has(callee) || calls.has(callee)) loads.set(call.node, { specifier, form: 'require', span: call.span, callee });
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

  // What a pattern holds stands in no other pattern between the two, so the closest one around it is its own.
  const around = innermost(destructured);
  const holding = (span: Span) => around(position(span.startLine, span.startColumn));
  for (const span of more) {
    const pattern = holding(span);
    if (pattern !== undefined) open.add(pattern.node);
  }
  const patterns = new Map<string, Entry[]>();
  for (const { from, name, value, defaulted } of entries.values()) {
    const holder = holding(from);
    const bound = defaults.get(at(value)) ?? value;
    // A pattern's value may be a pattern, which is then walked into.
    if (holder === undefined || !smallerPart(intervalOf(bound.span), holder)) continue;
    const pattern = holder.node;
    const local = /^[{[]/.test(bound.text) || bound.text === '' ? null : bound;
    const list = patterns.get(pattern) ?? [];
    patterns.set(pattern, list);
    list.push({ name, value: at(bound), local, span: value.span, defaulted: defaulted || defaults.has(at(value)) });
  }

  declarators.sort(byName);
  const region = innermost(regions);
  const ignored = (span: Span): boolean => region(position(span.startLine, span.startColumn)) !== undefined;

  const written = new Set(targets.map(unwrap));
  const tested = new Set(assigning.map(unwrap));

  const broken = touching(errors);
  // One literal, not two spread into one: every later step reads these, and an object that was spread is slower to read.
  const loaders = new Set<object>();
  return { loads, dynamics, awaits, calls, chains, thenParams, seconds, lists, leads, slots, exported, loaders, members, metas, made, names, declarators, patterns, unread, written, tested, handedOn, open, unwrap, ignored, broken };
}

/** What an expression reads: the members it takes, and of what. `through` holds the node of each member. */
function referent(syntax: Syntax, node: string): { readonly root: string; readonly members: readonly string[]; readonly through: readonly string[] } {
  const members: string[] = [];
  const through: string[] = [];
  let current = syntax.unwrap(node);
  // A member that gives a module, as `value` of a settled result does, is where the expression begins.
  for (let member = syntax.members.get(current); member !== undefined && !syntax.loads.has(current); member = syntax.members.get(current)) {
    members.push(member.name);
    through.push(current);
    current = syntax.unwrap(member.object);
  }
  return { root: current, members: members.reverse(), through: through.reverse() };
}

/** A name that a pattern takes. `defaulted` says of each step of the pattern whether a default may take its place. */
interface Taken {
  readonly path: readonly string[];
  readonly entry: Entry;
  readonly defaulted: readonly boolean[];
}

/** Every name a pattern takes, however deep, as the path from what is taken apart. */
function takenBy(syntax: Syntax, pattern: string, from: readonly string[], spend: Spend): Taken[] {
  const taken: Taken[] = [];
  const open = [{ pattern, from, above: [] as readonly boolean[] }];
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    for (const entry of syntax.patterns.get(next.pattern) ?? []) {
      // Each entry copies the path that leads to it.
      spend(next.from.length + 1);
      const names = [...next.from, entry.name];
      const defaulted = [...next.above, entry.defaulted];
      if (syntax.patterns.has(entry.value)) open.push({ pattern: entry.value, from: names, above: defaulted });
      else taken.push({ path: names, entry, defaulted });
    }
  }
  return taken;
}

/** A holding before its guard is read: where it stands, and whether the code says in some way that it may be missing. */
interface Above {
  readonly key: string;
  readonly span: Span;
  readonly read: string;
  readonly unsure: boolean;
}

type Found = Omit<ApiUse, 'in_error' | 'static_import' | 'guard' | 'within'> & {
  readonly static_import?: boolean;
  /** The code says in some way that the member may be missing. */
  readonly unsure?: boolean;
  readonly above?: readonly Above[];
  /** What the specifier of an import binds, or null for one that exports a name again. */
  readonly bound?: Target | null;
};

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
      const target = { specifier: source, members: [] };
      bindings.bind(whole.span, target);
      uses.push({ bound: target, key: apiKey(source, [], isNodeModule), form: 'module_import', span: statement.span, expression: whole.text, static_import: true });
    } else if (specifier !== undefined) {
      bound.add(node);
      if (typed.has(at(specifier))) continue;
      const name = unquote((match.get(exported ? 'export.name' : 'import.name') as Capture).text);
      const local = exported ? undefined : (match.get('import.alias') ?? match.get('import.name'));
      const target = local === undefined ? null : { specifier: source, members: [name] };
      if (local !== undefined && target !== null) bindings.bind(local.span, target);
      uses.push({
        bound: target,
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
    const target = { specifier: source, members: [] };
    bindings.bind(local.span, target);
    uses.push({ bound: target, key: apiKey(source, [], isNodeModule), form: 'require', span: statement.span, expression: local.text });
  }
  return uses;
}

/**
 * The statements' uses of a TypeScript file, with those marked that may be of a type: a name that is exported again, and an
 * import that no name reads where only a value can stand. A name in a type, one that an inner scope declares and one that
 * is only given on show no value. An import that a type does name, and that nothing reads as a value or gives on, is of a
 * type only.
 */
function markedTypes(statements: readonly Found[], matches: readonly Match[], syntax: Syntax, bindings: Bindings): Found[] {
  // Only these names are looked up: every other one would add to the work of a large file.
  const imported = new Set(statements.flatMap(({ bound, expression }) => (bound && expression !== null ? [expression] : [])));
  const values = new Set<Target>();
  const typed = new Set<Target>();
  const given = new Set<Target>();
  const note = (targets: Set<Target>, { text, span }: { readonly text: string; readonly span: Span }): void => {
    const target = imported.has(text) ? bindings.resolve(text, span) : null;
    if (target) targets.add(target);
  };

  for (const [node, name] of syntax.names) {
    if (syntax.handedOn.has(node)) note(given, name);
    else if (imported.has(name.text) && !syntax.ignored(name.span)) note(values, name);
  }
  const inTypes = new Set<string>();
  for (const match of matches) {
    const name = match.get('typed.name');
    if (name === undefined) continue;
    inTypes.add(at(name));
    note(typed, name);
  }
  for (const match of matches) {
    const name = match.get('clause.name');
    if (name !== undefined && !inTypes.has(at(name))) note(given, name);
  }

  return statements.map((use) => {
    const { bound } = use;
    if (bound === undefined || (bound !== null && values.has(bound))) return use;
    const only = bound !== null && typed.has(bound) && !given.has(bound) ? { type_only: true as const } : {};
    return { ...use, ...only, maybe_type: true as const };
  });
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
  /** The root is a name that was bound to a member of a module, not to the module. */
  readonly member?: boolean;
  /** The root is a load whose failure is caught, or a name that such a load was bound to. */
  readonly caught?: boolean;
  /** What taking `members` of it uses. */
  keys(members: readonly string[]): readonly Named[];
}

/** The members of a global, by name: the global itself is a use already, where its name stands. */
function membersOfGlobal(name: string, members: readonly string[], spend: Spend): Named[] {
  if (members.length === 0) return [];
  // Taken before the key is built: a long chain is copied into every key of it.
  spend(members.reduce((length, each) => length + each.length + 1, name.length));
  return [{ key: `global#${name}.${members.join('.')}`, form: 'member' }];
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
  if (load !== undefined && isLoad(syntax, bindings, load, environment)) {
    return { load: { ...load, node: root }, name: null, globalObject: false, caught: load.caught === true, keys: through(load.specifier, module(load.specifier, [], load.form)) };
  }

  // Nothing can shadow it, so no binding is looked up.
  if (syntax.metas.has(root)) {
    if (isGlobal?.(IMPORT_META) !== true) return undefined;
    return { load: null, name: IMPORT_META, globalObject: false, keys: (members) => membersOfGlobal(IMPORT_META, members, spend) };
  }

  const written = syntax.names.get(root);
  if (written === undefined) return undefined;
  const name = written.text;
  const named = { load: null, name, globalObject: false };
  const target = bindings.resolve(name, written.span);
  if (target === null) return undefined;
  if (target !== undefined) {
    const member = target.members.some((each) => each !== 'default');
    return { ...named, member, caught: target.caught === true, keys: through(target.specifier, module(target.specifier, target.members, 'member')) };
  }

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
        return [{ key: `global#${first}`, form: 'global' }, ...membersOfGlobal(first, rest, spend)];
      },
    };
  }
  return isGlobal?.(name) === true ? { ...named, keys: (members) => membersOfGlobal(name, members, spend) } : undefined;
}

/** Whether the value of `node` is what `createRequire` of Node gives, whatever name it was taken under. */
function makesRequire(syntax: Syntax, bindings: Bindings, node: string, environment: Environment): boolean {
  const callee = syntax.calls.get(syntax.unwrap(node));
  // What a call gives is not `createRequire` itself, which is taken from its module. So a chain of calls ends here.
  if (callee === undefined || syntax.calls.has(syntax.unwrap(callee))) return false;
  const { root, members } = referent(syntax, callee);
  return sourceOf(syntax, bindings, root, environment)?.keys(members).at(-1)?.key === 'node:module#createRequire';
}

/** Whether what a call by `load.callee` gives is a module: it calls `require`, or a `require` that `createRequire` gave. */
function isLoad(syntax: Syntax, bindings: Bindings, load: Load, environment: Environment): boolean {
  if (load.callee === undefined) return true;
  const callee = syntax.unwrap(load.callee);
  const name = syntax.names.get(callee);
  if (name === undefined) return makesRequire(syntax, bindings, callee, environment);
  const held = bindings.unchanged(name.text, name.span);
  if (held !== undefined && syntax.loaders.has(held)) return true;
  // A `require` that the file declares itself is not the loader.
  return name.text === 'require' && bindings.declarationOf(name.text, name.span) === undefined;
}

/** A promise of a module: of which `import()`, and whether a `.catch` takes its failure on the way. */
interface Promised {
  readonly origin: string;
  readonly caught: boolean;
}

/**
 * What the `import()` calls of a file give a module (D-63): an `await` of the promise, also through a name, a parameter of
 * `.then`, and a place in a list that is waited for with `Promise.all` or `Promise.allSettled` and taken apart by position.
 * Each is noted in `syntax.loads`, and a parameter or a place is read as a declaration of its own, so that it is read as
 * what `await import()` gives is. An `import()` that nothing takes so, or whose promise is also handed on, is `deferred`.
 * `caught`: the parts of the file whose failures a `.catch`, or a second function of `.then`, takes.
 */
function promiseLoads(syntax: Syntax, bindings: Bindings) {
  const { loads, dynamics, chains, names, patterns, unwrap } = syntax;
  if (dynamics.size === 0) return { declarators: [], deferred: [], caught: [] };
  /** The names that hold a promise, by declaration. */
  const kept = new Map<object, Promised>();
  const holding = new Set<string>();
  /** The places where such a name is taken on in a way that is read. */
  const read = new Set<string>();
  const declarationOf = ({ text, span }: Capture): object | undefined => bindings.unchanged(text, span);

  /** What `.catch` and `.finally` hand on, kept for each step, so that a long chain is walked once. */
  const bases = new Map<string, { readonly base: string; readonly caught: boolean }>();
  const baseOf = (node: string): { readonly base: string; readonly caught: boolean } => {
    const passed: { readonly step: string; readonly catches: boolean }[] = [];
    let current = unwrap(node);
    let found = bases.get(current);
    for (let chain = chains.get(current); found === undefined && chain !== undefined && chain.name !== 'then'; chain = chains.get(current)) {
      passed.push({ step: current, catches: chain.name === 'catch' });
      current = unwrap(chain.object);
      found = bases.get(current);
    }
    let result = found ?? { base: current, caught: false };
    for (let index = passed.length - 1; index >= 0; index -= 1) {
      const { step, catches } = passed[index] as (typeof passed)[number];
      result = { base: result.base, caught: result.caught || catches };
      bases.set(step, result);
    }
    return result;
  };

  /** The `import()` calls whose failure the list they stand in keeps from the file. */
  const listCaught = new Set<string>();
  const heldBy = (node: string): Promised | undefined => {
    const name = names.get(node);
    return name === undefined || !holding.has(name.text) ? undefined : kept.get(declarationOf(name) as object);
  };
  const promisedBy = (node: string): Promised | undefined => {
    const { base: current, caught } = baseOf(node);
    if (dynamics.has(current)) {
      return dynamics.get(current)?.specifier === '' ? undefined : { origin: current, caught: caught || listCaught.has(current) };
    }
    const held = heldBy(current);
    if (held === undefined) return undefined;
    read.add(current);
    return { origin: held.origin, caught: held.caught || caught || listCaught.has(held.origin) };
  };

  /** Where a chain of any steps begins, kept for each step, so that a long chain is walked once. */
  const roots = new Map<string, string>();
  const rootOf = (node: string): string => {
    const passed: string[] = [];
    let current = unwrap(node);
    for (let chain = chains.get(current); chain !== undefined && !roots.has(current); chain = chains.get(current)) {
      passed.push(current);
      current = unwrap(chain.object);
    }
    const root = roots.get(current) ?? current;
    for (const each of passed) roots.set(each, root);
    return root;
  };
  /** The list, when the `Promise` it is given to is the language's own. */
  const ofPromise = (list: List | undefined): List | undefined =>
    list !== undefined && bindings.declarationOf('Promise', list.of.span) === undefined ? list : undefined;
  /** The lists whose entries are noted already. */
  const marked = new Set<List>();
  const mark = (list: List): void => {
    if (marked.has(list)) return;
    marked.add(list);
    for (const element of list.elements) {
      const root = rootOf(at(element));
      const origin = dynamics.has(root) ? root : heldBy(root)?.origin;
      if (origin !== undefined) listCaught.add(origin);
    }
  };

  for (const { name, value } of syntax.declarators) {
    if (patterns.has(at(name)) || /^[{[]/.test(name.text)) continue;
    const promised = promisedBy(at(value));
    const declared = promised === undefined ? undefined : declarationOf(name);
    if (promised === undefined || declared === undefined) continue;
    kept.set(declared, promised);
    holding.add(name.text);
    if (!syntax.exported.has(at(name))) read.add(at(name));
  }

  // `allSettled` rejects never, and `any` only when every entry does.
  for (const list of syntax.lists.values()) {
    if ((list.kind === 'allSettled' || (list.kind === 'any' && list.elements.length > 1)) && ofPromise(list)) mark(list);
  }
  /** The chains whose failures the file takes: of a `.catch`, and of a `.then` with a second function. */
  const catching = [...chains].filter(([call, { name }]) => name === 'catch' || (name === 'then' && syntax.seconds.has(call)));
  // On a list, that takes the failures of the loads that stand in it, and of nothing else.
  for (const [, { object }] of catching) {
    const list = ofPromise(syntax.lists.get(rootOf(object)));
    if (list !== undefined) mark(list);
  }

  const taken = new Set<string>();
  const declarators: Declarator[] = [];
  /** `capture` is given the module: a name or a pattern, which is read as a declaration of it. */
  const give = (capture: Capture, { origin, caught }: Promised): void => {
    // Only a name or a pattern of members shows what is used. A list, a rest or a default is the promise handed on.
    if (!/^(\{|[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*$)/u.test(capture.text)) return;
    const { specifier, span } = dynamics.get(origin) as Dynamic;
    loads.set(at(capture), { specifier, form: 'dynamic_import', span, caught });
    declarators.push({ name: capture, value: capture });
    taken.add(origin);
  };

  /** The list that `node` waits for, when all of it is what comes: one of `Promise.all` or `Promise.allSettled`. */
  const listOf = (node: string): List | undefined => {
    const list = ofPromise(syntax.lists.get(baseOf(node).base));
    return list?.kind === 'any' ? undefined : list;
  };
  /** The places of settled results, whose `value` is the module. */
  const settled = new Map<object, Promised>();
  const apart = (pattern: string, list: List): void => {
    const slot = syntax.slots.get(pattern);
    if (slot === undefined) return;
    const all = [...list.elements].sort((a, b) => intervalOf(a.span).start - intervalOf(b.span).start);
    // After a spread, a position in the list says nothing of the position of what comes.
    const spread = all.findIndex(({ text }) => text.startsWith('...'));
    const elements = spread === -1 ? all : all.slice(0, spread);
    const commas = slot.commas.sort((a, b) => a - b);
    let position = 0;
    for (const place of slot.elements.sort((a, b) => intervalOf(a.span).start - intervalOf(b.span).start)) {
      while (position < commas.length && (commas[position] as number) < intervalOf(place.span).start) position += 1;
      const element = elements[position];
      const promised = element === undefined ? undefined : promisedBy(at(element));
      if (promised === undefined) continue;
      if (list.kind === 'all') give(place, promised);
      else if (!patterns.has(at(place))) {
        const declared = declarationOf(place);
        if (declared !== undefined) settled.set(declared, promised);
      } else {
        for (const { name, local } of patterns.get(at(place)) ?? []) if (name === 'value' && local !== null) give(local, promised);
      }
    }
  };

  /** The `await` nodes that wait for a list. */
  const awaited = new Map<string, List>();
  for (const { node, inner } of syntax.awaits) {
    const promised = promisedBy(inner);
    if (promised !== undefined) {
      const { specifier } = dynamics.get(promised.origin) as Dynamic;
      loads.set(at(node), { specifier, form: 'dynamic_import', span: node.span, caught: promised.caught });
      taken.add(promised.origin);
      continue;
    }
    const list = listOf(inner);
    if (list !== undefined) awaited.set(at(node), list);
  }
  for (const [call, { object, name }] of chains) {
    const promised = promisedBy(object);
    const param = name === 'then' ? syntax.thenParams.get(call) : undefined;
    if (param === undefined) continue;
    if (promised !== undefined) give(param, promised);
    else {
      const list = listOf(object);
      if (list !== undefined) apart(at(param), list);
    }
  }
  if (awaited.size > 0) {
    for (const { name, value } of syntax.declarators) {
      const list = awaited.get(unwrap(at(value)));
      if (list !== undefined) apart(at(name), list);
    }
  }
  if (settled.size > 0) {
    for (const [node, member] of syntax.members) {
      const object = member.name === 'value' ? names.get(unwrap(member.object)) : undefined;
      const promised = object === undefined ? undefined : settled.get(declarationOf(object) as object);
      if (promised === undefined) continue;
      const { specifier, span } = dynamics.get(promised.origin) as Dynamic;
      loads.set(node, { specifier, form: 'dynamic_import', span, caught: promised.caught });
      taken.add(promised.origin);
    }
  }

  if (holding.size > 0) {
    for (const [node, name] of names) {
      if (!holding.has(name.text) || read.has(node)) continue;
      const held = kept.get(declarationOf(name) as object);
      if (held !== undefined) taken.delete(held.origin);
    }
  }
  const deferred = [...dynamics].filter(([call, { specifier }]) => specifier !== '' && !taken.has(call)).map(([, load]) => load);

  /** Whether a chain is one of a promise that stems from an `import()`, through any of its steps. */
  const loading = (node: string): boolean => {
    const root = rootOf(node);
    const name = names.get(root);
    return dynamics.has(root) || (name !== undefined && kept.has(declarationOf(name) as object));
  };
  const caught: Interval[] = [];
  for (const [call, { object, name, span }] of catching) {
    const second = name === 'then' ? syntax.seconds.get(call) : undefined;
    if (!loading(object)) continue;
    const { start, end } = intervalOf(span);
    caught.push({ start, end: second === undefined ? end : intervalOf(second.span).start });
  }

  return { declarators, deferred, caught };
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

/** The key of `names` in `source` where that is a member: not a module, nor a global by itself. */
function holdingOf(source: Source, names: readonly string[]): string | undefined {
  const found = source.keys(names).at(-1);
  if (found === undefined || found.key === moduleOfKey(found.key)) return undefined;
  return found.form === 'global' && found.key.startsWith('global#') ? undefined : found.key;
}

/**
 * How many of `names` stand above the first `?.` that says a member may be missing: one that is taken after a member.
 * Directly after a module, `import.meta` or a global it says nothing of what is taken. Infinity where there is none.
 */
function missingFrom(source: Source, names: readonly string[], optional: (length: number) => boolean): number {
  for (let length = 0; length < names.length && length <= MAX_HOLDINGS; length += 1) {
    if (!optional(length)) continue;
    if (length === 0 ? source.member === true : holdingOf(source, names.slice(0, length)) !== undefined) return length;
  }
  return Number.POSITIVE_INFINITY;
}

/**
 * What stands above the last of `names` in `source`, the nearest first. The global itself is a use already, and a module
 * is one where it is loaded. `step` says where the chain of so many names stands.
 */
function aboveOf(source: Source, names: readonly string[], read: string, step: (length: number) => Pick<Above, 'span' | 'unsure'>): Above[] {
  const above: Above[] = [];
  for (let length = Math.min(names.length - 1, MAX_HOLDINGS); length > 0; length -= 1) {
    const key = holdingOf(source, names.slice(0, length));
    if (key !== undefined) above.push({ key, read, ...step(length) });
  }
  return above;
}

/** The uses of one expression: what stands above is of the last of them, the member itself. */
function usedBy(keys: readonly Named[], use: Pick<Found, 'span' | 'expression' | 'unsure'>, above: () => readonly Above[]): Found[] {
  return keys.map((each, index) => {
    const last = index === keys.length - 1;
    const held = last ? above() : [];
    return { ...each, ...use, unsure: last && use.unsure === true, ...(held.length === 0 ? {} : { above: held }) };
  });
}

/** The uses of what `require` and `import()` load, and of the members of every bound or global name. */
function expressionUses(syntax: Syntax, bindings: Bindings, environment: Environment): Found[] {
  const promised = promiseLoads(syntax, bindings);
  const uses: Found[] = [];
  /** Loads that a member or a pattern reads from: the module as a whole is not what they use. */
  const read = new Set<string>();
  /** Member chains a pattern takes apart, which therefore are not uses of their own. */
  const apart = new Set<string>();
  /** The name a load is given, and what that name stands for. */
  const named = new Map<string, string>();
  const whole = new Map<string, Target>();

  // What `.then` or a list gives a name is read where it stands, as a declaration is.
  if (promised.declarators.length > 0) syntax.declarators.push(...promised.declarators);
  syntax.declarators.sort(byName);
  for (const { name, value } of syntax.declarators) {
    const pattern = at(name);
    if (environment.loading && !syntax.patterns.has(pattern) && makesRequire(syntax, bindings, at(value), environment)) {
      const declared = bindings.unchanged(name.text, name.span);
      if (declared !== undefined) syntax.loaders.add(declared);
      continue;
    }
    const { root, members, through } = referent(syntax, at(value));
    const source = sourceOf(syntax, bindings, root, environment);
    if (source === undefined) continue;
    const { load } = source;
    if (!syntax.patterns.has(pattern)) {
      // A load gives its name a meaning. Another name for a bound one does not.
      if (load !== null && !/^[{[]/.test(name.text) && name.text !== '') {
        const target = { specifier: load.specifier, members, caught: source.caught === true };
        bindings.bind(name.span, target);
        if (members.length === 0) {
          named.set(root, name.text);
          whole.set(root, target);
        }
      }
      continue;
    }
    const taken = takenBy(syntax, pattern, members, environment.spend);
    for (const { path: names, entry, defaulted } of taken) {
      const from = missingFrom(source, names, (length) => syntax.members.get(through[length] ?? '')?.optional === true);
      // The step of the pattern that gives the name of so many: a default there says that it may be missing.
      const byDefault = defaulted.indexOf(true);
      const missing = Math.min(from, byDefault === -1 ? Number.POSITIVE_INFINITY : members.length + byDefault);
      // A chain of the expression stands at its member, and a longer one at the value that the pattern takes apart.
      const step = (length: number): Pick<Above, 'span' | 'unsure'> => ({
        span: syntax.members.get(through[length - 1] ?? '')?.span ?? value.span,
        unsure: source.caught === true || from <= length || defaulted.slice(0, Math.max(0, length - members.length)).includes(true),
      });
      const use = { span: entry.span, expression: entry.local?.text ?? null, unsure: source.caught === true || missing < names.length };
      uses.push(...usedBy(source.keys(names), use, () => aboveOf(source, names, syntax.unwrap(at(value)), step)));
      if (entry.local === null) continue;
      if (load !== null) {
        bindings.bind(entry.local.span, { specifier: load.specifier, members: names, caught: source.caught === true });
        continue;
      }
      // The running version that is taken out of the process by a pattern keeps its meaning.
      const version = /^node:process#(versions?(\..*)?)$/.exec(source.keys(names).at(-1)?.key ?? '')?.[1];
      if (version !== undefined) bindings.bind(entry.local.span, { specifier: 'node:process', members: version.split('.') });
    }
    if (taken.length > 0) {
      if (load !== null) read.add(load.node);
      apart.add(syntax.unwrap(at(value)));
    }
  }

  // Every loader is noted now.
  for (const [node, load] of syntax.loads) if (!isLoad(syntax, bindings, load, environment)) syntax.loads.delete(node);

  const inner = new Set<string>();
  for (const { object } of syntax.members.values()) inner.add(syntax.unwrap(object));
  for (const [node, member] of syntax.members) {
    // Only the outermost member of a chain names the API.
    if (inner.has(node) || syntax.loads.has(node) || syntax.ignored(member.span)) continue;
    const { root, members, through } = referent(syntax, node);
    const source = sourceOf(syntax, bindings, root, environment);
    if (source === undefined) continue;
    if (source.load !== null) read.add(source.load.node);
    // `globalThis.name = …` gives the global a value, which is no use of it.
    if (apart.has(node) || (source.globalObject && members.length === 1 && syntax.unread.has(node))) continue;
    const expression = source.name === null ? null : [source.name, ...members].join('.');
    const from = missingFrom(source, members, (length) => syntax.members.get(through[length] as string)?.optional === true);
    const step = (length: number): Pick<Above, 'span' | 'unsure'> => ({
      span: (syntax.members.get(through[length - 1] as string) as Member).span,
      unsure: source.caught === true || from <= length,
    });
    // A member that is only written, or read to test it, may be missing: the code gives it its value.
    const unsure = source.caught === true ||from < members.length || syntax.written.has(node) || syntax.tested.has(node);
    const use = { span: member.span, expression, unsure };
    uses.push(...usedBy(source.keys(members), use, () => aboveOf(source, members, node, step)));
  }

  for (const [node, load] of syntax.loads) {
    if (!read.has(node)) {
      const key = apiKey(load.specifier, [], environment.isNodeModule);
      const bound = whole.get(node);
      const use = { key, form: load.form, span: load.span, expression: named.get(node) ?? null, unsure: load.caught === true };
      uses.push({ ...use, ...(bound === undefined ? {} : { bound }) });
    }
  }
  for (const { specifier, span } of promised.deferred) {
    // An `import()` in a type loads nothing. Code that a promise is handed to may take its failure, which cannot be seen.
    if (syntax.ignored(span) || syntax.leads.has(position(span.startLine, span.startColumn))) continue;
    uses.push({ key: apiKey(specifier, [], environment.isNodeModule), form: 'deferred_import', span, expression: null, unsure: true });
  }
  if (promised.caught.length === 0) return uses;
  const caughtAt = innermost(promised.caught);
  return uses.map((use) => {
    if (caughtAt(position(use.span.startLine, use.span.startColumn)) === undefined) return use;
    const above = use.above?.map((each) => ({ ...each, unsure: true }));
    return { ...use, unsure: true, ...(above === undefined ? {} : { above }) };
  });
}

/** What the file does with a name that stands for a whole module. */
interface Sight {
  readonly values: Set<string>;
  readonly types: Set<string>;
  /** Something is done with the name that does not show what is used of it. */
  unseen: boolean;
}

/**
 * The uses, with the members of each import of a whole module all of whose names are in sight (D-58): a name stands only
 * before literal members, or a pattern takes literal members from it. A member in a type loads nothing, so the members of
 * types count only where no value is taken.
 */
function withMembers(found: readonly Found[], matches: readonly Match[], syntax: Syntax, bindings: Bindings, environment: Environment): readonly Found[] {
  const sights = new Map<Target, Sight>();
  /** The names to look up: every other one would add to the work of a large file. */
  const names = new Set<string>();
  for (const { bound, expression } of found) {
    if (!bound || bound.members.length > 0 || expression === null) continue;
    sights.set(bound, { values: new Set(), types: new Set(), unseen: false });
    names.add(expression);
  }
  if (sights.size === 0) return found;

  const objects = new Map<string, string>();
  for (const { object, name } of syntax.members.values()) objects.set(syntax.unwrap(object), name);
  /** Where each name is declared, which is no use of it. */
  const declared = new Set<string>();
  const taken = new Map<string, readonly Entry[]>();
  for (const { name, value } of syntax.declarators) {
    const pattern = at(name);
    declared.add(pattern);
    const entries = syntax.patterns.get(pattern);
    if (entries !== undefined && !syntax.open.has(pattern)) taken.set(syntax.unwrap(at(value)), entries);
  }
  const inTypes = new Set<string>();
  const qualified = new Map<string, string>();
  /** The names that an export declares, which hands them on. */
  const exported = new Set<string>();
  /** The names that `'member' in ns` asks, which reads nothing of them. */
  const asked = new Set<string>();
  for (const match of matches) {
    const tested = match.get('asked.in');
    if (tested !== undefined) asked.add(at(tested));
    const handed = match.get('exported.name');
    if (handed !== undefined) exported.add(at(handed));
    const declaration = match.get('import.default') ?? match.get('import.namespace') ?? match.get('equals.local');
    if (declaration !== undefined) declared.add(at(declaration));
    const typed = match.get('typed.name');
    if (typed !== undefined) inTypes.add(at(typed));
    const module = match.get('qualified.module');
    if (module !== undefined) qualified.set(at(module), (match.get('qualified.name') as Capture).text);
  }

  for (const [node, { text, span }] of syntax.names) {
    if (!names.has(text) || asked.has(node) || (declared.has(node) && !exported.has(node))) continue;
    const target = bindings.resolve(text, span);
    const sight = target ? sights.get(target) : undefined;
    if (sight === undefined) continue;
    if (exported.has(node)) {
      sight.unseen = true;
      continue;
    }
    const type = qualified.get(node);
    const member = objects.get(node);
    const entries = taken.get(node);
    if (type !== undefined) sight.types.add(type);
    else if (member !== undefined) (syntax.ignored(span) ? sight.types : sight.values).add(member);
    else if (entries !== undefined) for (const { name } of entries) sight.values.add(name);
    else if (!inTypes.has(node)) sight.unseen = true;
  }

  return found.map((use) => {
    const { bound } = use;
    const sight = bound ? sights.get(bound) : undefined;
    if (!bound || sight === undefined || sight.unseen) return use;
    const seen = sight.values.size > 0 ? sight.values : sight.types;
    if (seen.size === 0) return use;
    const members = [...seen].map((name) => apiKey(bound.specifier, [name], environment.isNodeModule));
    environment.spend(members.reduce((length, key) => length + key.length, 0));
    return { ...use, members };
  });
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
    uses.push({ ...found, form: 'construct', span, expression, unsure: source.caught === true });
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
    declarationOf: (name, place) => bindings.declarationOf(name, place) ?? name,
    keyOf(specifier, members) {
      const key = apiKey(specifier, members, environment.isNodeModule);
      environment.spend(key.length);
      return key;
    },
  };
}

const byPlace = (a: ApiUse, b: ApiUse): number => a.span.startLine - b.span.startLine || a.span.startColumn - b.span.startColumn;

/** The use with its guard, and with the guard of each thing above it. */
function guarded({ above, unsure, bound: _bound, ...use }: Found, syntax: Syntax, conditions: Conditions | undefined): ApiUse {
  const full = { static_import: false, ...use, in_error: syntax.broken(use.span) };
  const guard = (conditions === undefined ? null : guardOf(full, conditions)) ?? (unsure === true ? ({ kind: 'unread' } as const) : null);
  const versions = full.static_import || conditions === undefined || conditions.versions.length === 0 ? {} : { versions: conditions.versions };
  if (above === undefined) return { ...full, ...versions, guard };
  // A test of the member proves that what holds it is there, but is no published form of a test of that.
  const tested = conditions?.present(use.key, position(use.span.startLine, use.span.startColumn)) === true;
  const within = above.map(({ key, span, read, unsure }): Holding => {
    const own = conditions === undefined ? null : guardOf({ key, span, static_import: false }, conditions);
    return { key, read, guard: own ?? (unsure || tested ? { kind: 'unread' } : null) };
  });
  return { ...full, ...versions, guard, within };
}

/** `typed`: the file is one of TypeScript, where a name may be a type. */
function usesOf(captures: readonly Capture[], input: AnalyseInput, typed: boolean): ApiUse[] {
  // Called, not spread: the two questions may be methods of the input.
  const environment: Environment = {
    isNodeModule: (specifier) => input.isNodeModule(specifier),
    ...(input.isGlobal === undefined ? {} : { isGlobal: input.isGlobal.bind(input) }),
    spend: workBound(),
    // Without the word, no call by another name than `require` loads.
    loading: waysOf(input.content).creates,
  };
  const matches = matchesOf(captures);
  const bindings = bindingsOf(captures, environment.spend);
  const syntax = syntaxOf(matches, environment.loading, typed);
  // `globalThis.name = …` gives the global a value too.
  for (const node of [...syntax.written, ...syntax.tested]) {
    const member = syntax.members.get(node);
    const object = member === undefined ? undefined : syntax.names.get(syntax.unwrap(member.object));
    if (member === undefined || object === undefined || !/^(globalThis|global)$/.test(object.text)) continue;
    if (bindings.resolve(object.text, object.span) === undefined) bindings.own(member.name);
  }
  const statements = statementUses(matches, bindings, environment.isNodeModule);
  const found = typed ? markedTypes(statements, matches, syntax, bindings) : statements;
  // Before the members: a global stands before the member that is taken of it.
  if (environment.isGlobal !== undefined) found.push(...globalUses(syntax, bindings, environment.isGlobal));
  found.push(...expressionUses(syntax, bindings, environment));
  // After those: by now every load has given its names their meaning.
  found.push(...constructUses(syntax, bindings, environment));
  // Read last, when every load has given its names their meaning. A static import needs no test read for it.
  const tested = found.some((use) => use.static_import !== true);
  const conditions = tested ? conditionsOf(matches, expressionsOf(syntax, bindings, environment), NODE_RUNTIME, found) : undefined;
  return withMembers(found, matches, syntax, bindings, environment)
    .map((each): ApiUse => {
      const use = guarded(each, syntax, conditions);
      const global = /^global#([^.#]*)/.exec(use.key)?.[1];
      return global !== undefined && bindings.owns(global) ? { ...use, assigned: true } : use;
    })
    .sort(byPlace);
}

export function createUseAnalyser(options: { readonly engine: GrammarEngine; readonly moduleDirs: readonly string[] }): UseAnalyser {
  interface Reader {
    readonly dir: string;
    readonly language: Language;
  }
  let claimed: ReadonlyMap<string, Reader> | undefined;
  /** Which module reads files of each extension, and with which queries. */
  function extensions(): ReadonlyMap<string, Reader> {
    if (claimed !== undefined) return claimed;
    const found = new Map<string, Reader>();
    for (const dir of options.moduleDirs) {
      const read = readManifest(dir);
      if (!read.ok) continue;
      const language = read.manifest.name === 'typescript' ? USE_QUERIES.typescript : USE_QUERIES.javascript;
      for (const extension of read.manifest.extensions) found.set(extension.toLowerCase(), { dir, language });
    }
    claimed = found;
    return found;
  }

  const loads = new Map<string, Promise<LoadedGrammar>>();
  async function load(dir: string, queries: UseQueries): Promise<LoadedGrammar> {
    const read = readModuleInputs(dir);
    if (!read.ok) throw new Error('module_unreadable');
    return options.engine.load({ ...read.input, queries });
  }
  function loaded({ dir, language }: Reader, ways: Ways): Promise<LoadedGrammar> {
    const name = `${Object.values(ways).join(' ')} ${dir}`;
    let loading = loads.get(name);
    if (loading === undefined) {
      loading = load(dir, language(ways));
      loads.set(name, loading);
      // A failed load is tried again by the next file.
      loading.catch(() => loads.delete(name));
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
        const run: GrammarRunResult = await (await loaded(reader, waysOf(input.content))).run(input.content);
        const uses = usesOf(run.captures, input, reader.language === USE_QUERIES.typescript);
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
