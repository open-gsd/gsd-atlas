/**
 * Which APIs a file's text uses, as far as the text alone proves it (RULE-05, D-01). Every module is read, Node's and any
 * other: an import, a re-export, a `require`, an awaited import with a literal name, and a member of a name those bind,
 * while nothing shadows it. A computed member, a name handed on and a method on a value of unknown type give nothing: a
 * member is never matched by its name alone.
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
import { matchesOf, USE_QUERIES } from './queries.ts';
import type { Match, UseQueries } from './queries.ts';

/** A declaration file holds types only, so nothing in it is a use. */
const DECLARATION_FILE = /\.d\.[cm]?ts$/i;

export type UseForm = 'named_import' | 'reexport' | 'module_import' | 'member' | 'require' | 'dynamic_import' | 'global';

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
}

/** Why a text could not be read. Each is a reason the judge may give for an unchecked rule. */
export type UnanalysedReason = 'language_not_supported' | 'parse_failed' | 'file_too_large';

export type Analysis = { readonly uses: readonly ApiUse[] } | { readonly unchecked: UnanalysedReason };

export interface AnalyseInput {
  /** The file's path, for its extension. */
  readonly path: string;
  readonly content: string;
  /** Whether a specifier, as written, names a module of Node. */
  isNodeModule(specifier: string): boolean;
}

export interface UseAnalyser {
  /** Never rejects: what cannot be read is `unchecked`. */
  analyse(input: AnalyseInput): Promise<Analysis>;
  /** Release the grammars this analyser loaded. */
  dispose(): Promise<void>;
}

/** The text of a string literal without its quotes. A longer literal than a capture keeps is empty. */
const unquote = (text: string): string => (/^(['"]).*\1$/s.test(text) ? text.slice(1, -1) : text);

const at = (capture: Capture): string => nodeOf(capture.span);

/** The key of `members` of the module `specifier`. */
function apiKey(specifier: string, members: readonly string[], isNodeModule: AnalyseInput['isNodeModule']): string {
  const node = isNodeModule(specifier);
  let module = node ? specifier.replace(/^node:/, '') : specifier;
  // The default export is the module itself.
  let rest = members[0] === 'default' ? members.slice(1) : members;
  // `fs.promises.x` and `node:fs/promises#x` are one key: the second.
  if (node && rest.length > 1 && rest[0] === 'promises' && isNodeModule(`node:${module}/promises`)) {
    module = `${module}/promises`;
    rest = rest.slice(1);
  }
  const base = node ? `node:${module}` : module;
  return rest.length === 0 ? base : `${base}#${rest.join('.')}`;
}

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

/** What the matches say about the expressions of one file. */
interface Syntax {
  readonly loads: Map<string, Load>;
  readonly members: ReadonlyMap<string, Member>;
  /** Every plain name read or written, by where it stands. */
  readonly names: ReadonlyMap<string, Capture>;
  /** In the order they stand in the file. */
  readonly declarators: readonly { readonly name: Capture; readonly value: string }[];
  readonly patterns: ReadonlyMap<string, readonly Entry[]>;
  /** The node inside the wrappers that leave its value what it was. */
  unwrap(node: string): string;
  /** Whether a node stands where no name is a use: in a type, or in a closing tag. */
  ignored(span: Span): boolean;
}

function syntaxOf(matches: readonly Match[]): Syntax {
  const wraps = new Map<string, string>();
  const defaults = new Map<string, Capture>();
  const members = new Map<string, Member>();
  const names = new Map<string, Capture>();
  const loads = new Map<string, Load>();
  const dynamics = new Map<string, string>();
  const awaits: { readonly node: Capture; readonly inner: string }[] = [];
  const declarators: { name: Capture; value: string }[] = [];
  const entries: { readonly pattern: string; readonly name: string; readonly value: Capture }[] = [];
  const regions: Interval[] = [];

  const unwrap = (node: string): string => {
    let current = node;
    for (let inner = wraps.get(current); inner !== undefined; inner = wraps.get(current)) current = inner;
    return current;
  };

  for (const match of matches) {
    const member = match.get('member.node');
    if (member !== undefined) {
      const index = match.get('member.string');
      const name = index === undefined ? (match.get('member.property') as Capture).text : unquote(index.text);
      if (name !== '') members.set(at(member), { object: at(match.get('member.object') as Capture), name, span: member.span });
      continue;
    }
    const plain = match.get('name.node');
    if (plain !== undefined) {
      names.set(at(plain), plain);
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
      dynamics.set(at(dynamic), unquote((match.get('dynamic.source') as Capture).text));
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
    const region = match.get('ignored.type') ?? match.get('ignored.jsx');
    if (region !== undefined) regions.push(intervalOf(region.span));
  }

  for (const { node, inner } of awaits) {
    const specifier = dynamics.get(unwrap(inner));
    if (specifier !== undefined && specifier !== '') loads.set(at(node), { specifier, form: 'dynamic_import', span: node.span });
  }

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

  return { loads, members, names, declarators, patterns, unwrap, ignored };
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
function takenBy(syntax: Syntax, pattern: string, from: readonly string[]): { readonly path: readonly string[]; readonly entry: Entry }[] {
  const taken: { path: readonly string[]; entry: Entry }[] = [];
  const open = [{ pattern, from }];
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    for (const entry of syntax.patterns.get(next.pattern) ?? []) {
      const names = [...next.from, entry.name];
      if (syntax.patterns.has(entry.value)) open.push({ pattern: entry.value, from: names });
      else taken.push({ path: names, entry });
    }
  }
  return taken;
}

type Found = Omit<ApiUse, 'in_error' | 'static_import'> & { readonly static_import?: boolean };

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

/** What the root of an expression stands for: a load, or a name that was bound to a module. */
interface Source {
  readonly specifier: string;
  readonly members: readonly string[];
  readonly form: 'require' | 'dynamic_import' | 'member';
  /** The load's node, when the root is one. */
  readonly load: string | null;
  /** The name, when the root is one. */
  readonly name: string | null;
}

function sourceOf(syntax: Syntax, bindings: Bindings, root: string): Source | undefined {
  const load = syntax.loads.get(root);
  if (load !== undefined) return { specifier: load.specifier, members: [], form: load.form, load: root, name: null };
  const name = syntax.names.get(root);
  if (name === undefined) return undefined;
  const target = bindings.resolve(name.text, name.span);
  return target === undefined || target === null ? undefined : { ...target, form: 'member', load: null, name: name.text };
}

/** The uses of what `require` and an awaited `import()` load, and of the members of every bound name. */
function expressionUses(syntax: Syntax, bindings: Bindings, isNodeModule: AnalyseInput['isNodeModule']): Found[] {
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
    const source = sourceOf(syntax, bindings, root);
    if (source === undefined) continue;
    const from = [...source.members, ...members];
    if (!syntax.patterns.has(pattern)) {
      // A load gives its name a meaning. Another name for a bound one does not.
      if (source.load !== null && !/^[{[]/.test(name.text) && name.text !== '') {
        bindings.bind(name.span, { specifier: source.specifier, members: from });
        if (members.length === 0) named.set(root, name.text);
      }
      continue;
    }
    const taken = takenBy(syntax, pattern, from);
    for (const { path: names, entry } of taken) {
      uses.push({ key: apiKey(source.specifier, names, isNodeModule), form: source.form, span: entry.span, expression: entry.local?.text ?? null });
      if (source.load !== null && entry.local !== null) bindings.bind(entry.local.span, { specifier: source.specifier, members: names });
    }
    if (taken.length > 0) {
      if (source.load !== null) read.add(source.load);
      apart.add(syntax.unwrap(value));
    }
  }

  const inner = new Set<string>();
  for (const { object } of syntax.members.values()) inner.add(syntax.unwrap(object));
  for (const [node, member] of syntax.members) {
    // Only the outermost member of a chain names the API.
    if (inner.has(node) || syntax.ignored(member.span)) continue;
    const { root, members } = referent(syntax, node);
    const source = sourceOf(syntax, bindings, root);
    if (source === undefined) continue;
    if (source.load !== null) read.add(source.load);
    if (apart.has(node)) continue;
    const expression = source.name === null ? null : [source.name, ...members].join('.');
    uses.push({ key: apiKey(source.specifier, [...source.members, ...members], isNodeModule), form: source.form, span: member.span, expression });
  }

  for (const [node, load] of syntax.loads) {
    if (!read.has(node)) {
      uses.push({ key: apiKey(load.specifier, [], isNodeModule), form: load.form, span: load.span, expression: named.get(node) ?? null });
    }
  }
  return uses;
}

const byPlace = (a: ApiUse, b: ApiUse): number => a.span.startLine - b.span.startLine || a.span.startColumn - b.span.startColumn;

function usesOf(captures: readonly Capture[], isNodeModule: AnalyseInput['isNodeModule']): ApiUse[] {
  const matches = matchesOf(captures);
  const bindings = bindingsOf(captures);
  const syntax = syntaxOf(matches);
  const found = [...statementUses(matches, bindings, isNodeModule), ...expressionUses(syntax, bindings, isNodeModule)];
  return found.map((use): ApiUse => ({ static_import: false, ...use, in_error: false })).sort(byPlace);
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
    async analyse({ path: file, content, isNodeModule }) {
      const reader = extensions().get(path.posix.extname(file).toLowerCase());
      if (reader === undefined) return { unchecked: 'language_not_supported' };
      if (Buffer.byteLength(content) > GRAMMAR_LIMITS.sourceBytes) return { unchecked: 'file_too_large' };
      if (DECLARATION_FILE.test(file)) return { uses: [] };
      let run: GrammarRunResult;
      try {
        run = await (await loaded(reader)).run(content);
      } catch {
        return { unchecked: 'parse_failed' };
      }
      // What the parser had to guess at proves nothing.
      if (run.errorBytes > 0 || run.missingNodes > 0) return { unchecked: 'parse_failed' };
      return { uses: usesOf(run.captures, isNodeModule) };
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
