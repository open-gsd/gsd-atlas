/**
 * One parser for declaration files (SDK-02, D-08; ADR 33, Proposed): what each file declares, which of it is marked
 * `@deprecated`, and the catalog rows that follow. The parser is the TypeScript package Atlas depends on, whatever
 * version the project installed, and it is loaded on first use. A declaration file is untrusted text: it is parsed,
 * never run.
 */
import { createRequire } from 'node:module';

import type ts from 'typescript';

import type { SdkSymbolRow } from '../../fact-store/index.ts';
import { WORDS } from '../node/replacement.ts';

/** `instance_*` members are reached through a value of the type, which no import or global name gives (D-08). */
export type ApiKind =
  | 'module'
  | 'namespace'
  | 'function'
  | 'variable'
  | 'class'
  | 'interface'
  | 'type'
  | 'enum'
  | 'method'
  | 'property'
  | 'instance_method'
  | 'instance_property';

export interface ApiDeclared {
  readonly what: 'api';
  /** Null for the global scope, '' for the file's own module, else the name of a `declare module`. */
  readonly scope: string | null;
  /** The names that lead to it inside its scope. */
  readonly path: readonly string[];
  readonly kind: ApiKind;
  /** The first line of the declaration. */
  readonly declaration: string | null;
  /** Set by an `@deprecated` tag, with the tag's text as written. */
  readonly deprecated: { readonly note: string | null } | null;
  /** The named type of a variable, whose members the variable has. */
  readonly typeName: string | null;
}

/** A `/// <reference ... />` line. */
export interface ReferenceDeclared {
  readonly what: 'reference';
  readonly lib: string | null;
  readonly path: string | null;
}

/** `export = a.b`. */
export interface AssignDeclared {
  readonly what: 'assign';
  readonly scope: string | null;
  readonly target: readonly string[];
}

/** `export ... from`, `export { a as b }` or `export default a`. Null `names` is `export *`. */
export interface ExportDeclared {
  readonly what: 'export';
  readonly scope: string | null;
  readonly from: string | null;
  readonly names: readonly { readonly local: string; readonly exported: string }[] | null;
  /** The name in `export * as name`. */
  readonly namespace: string | null;
}

/** An import that an export may hand on. Null `name` is the whole module. */
export interface ImportDeclared {
  readonly what: 'import';
  readonly scope: string | null;
  readonly local: string;
  readonly from: string;
  readonly name: string | null;
}

export type Declared = ApiDeclared | ReferenceDeclared | AssignDeclared | ExportDeclared | ImportDeclared;

/** One declaration with the path it is reached by and the file it stands in. */
export interface Placed {
  readonly path: readonly string[];
  readonly api: ApiDeclared;
  readonly sourceUrl: string;
}

/** The declarations under one key prefix: `lib`, `global`, or a module specifier. */
export interface Scope {
  readonly prefix: string;
  readonly items: readonly Placed[];
}

const MAX_DEPTH = 8;
const MAX_LINE = 300;
const MAX_NOTE = 200;
/** How much of a tag's text is looked at: a note is shown on one line, and the patterns over it must stay quick. */
const MAX_TAG = 2000;
/** The most declarations that the types of variables may add up to. */
const MAX_ITEMS = 200_000;
const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

type Compiler = typeof ts;
const load = createRequire(import.meta.url);
let loaded: Compiler | undefined;
const compiler = (): Compiler => (loaded ??= load('typescript') as Compiler);

/** What one declaration file says. Throws for a file the parser cannot read. */
export function declarationsIn(text: string, fileName: string): readonly Declared[] {
  const api = compiler();
  const source = api.createSourceFile(fileName, text, api.ScriptTarget.Latest, true, api.ScriptKind.TS);
  // The syntax errors of a single parsed file are on no public field.
  if (((source as { parseDiagnostics?: readonly unknown[] }).parseDiagnostics?.length ?? 0) > 0) throw new Error('not a declaration file');

  const out: Declared[] = [];
  for (const { fileName: lib } of source.libReferenceDirectives) out.push({ what: 'reference', lib, path: null });
  for (const { fileName: referenced } of source.referencedFiles) out.push({ what: 'reference', lib: null, path: referenced });

  const nameOf = (name: ts.Node | undefined): string | null =>
    name !== undefined && (api.isIdentifier(name) || api.isStringLiteral(name)) && IDENTIFIER.test(name.text) ? name.text : null;
  const has = (node: ts.Declaration, flag: ts.ModifierFlags): boolean => (api.getCombinedModifierFlags(node) & flag) !== 0;

  const add = (node: ts.Node, scope: string | null, path: readonly string[], kind: ApiKind, typeName: string | null = null, shown: ts.Node = node): void => {
    const tag = api.getJSDocDeprecatedTag(node);
    out.push({
      what: 'api',
      scope,
      path,
      kind,
      declaration: shown.getText(source).split('\n', 1)[0]!.trim().slice(0, MAX_LINE),
      deprecated: tag === undefined ? null : { note: api.getTextOfJSDocComment(tag.comment)?.trim().slice(0, MAX_TAG) || null },
      typeName,
    });
  };

  const members = (list: ts.NodeArray<ts.ClassElement | ts.TypeElement>, scope: string | null, path: readonly string[], instance: boolean): void => {
    for (const member of list) {
      const method = api.isMethodSignature(member) || api.isMethodDeclaration(member);
      const property =
        api.isPropertySignature(member) || api.isPropertyDeclaration(member) || api.isGetAccessorDeclaration(member) || api.isSetAccessorDeclaration(member);
      const name = method || property ? nameOf(member.name) : null;
      if (name === null || has(member, api.ModifierFlags.Private)) continue;
      const onValue = !instance || has(member, api.ModifierFlags.Static);
      const kind: ApiKind = onValue ? (method ? 'method' : 'property') : method ? 'instance_method' : 'instance_property';
      add(member, scope, [...path, name], kind);
    }
  };

  /** The name a declaration is exported under: `default` for `export default`, else its own. */
  const declaredName = (node: ts.FunctionDeclaration | ts.ClassDeclaration | ts.InterfaceDeclaration): string | null =>
    has(node, api.ModifierFlags.Default) ? 'default' : nameOf(node.name);

  const namesOf = (node: ts.EntityName | ts.Expression): readonly string[] | null => {
    const parts = node.getText(source).split('.');
    return parts.every((part) => IDENTIFIER.test(part)) ? parts : null;
  };

  /** The imports and exports of one scope, which say what else the module hands out. */
  const link = (statement: ts.Statement, scope: string | null): void => {
    if (api.isImportDeclaration(statement) && api.isStringLiteral(statement.moduleSpecifier)) {
      const from = statement.moduleSpecifier.text;
      const clause = statement.importClause;
      const take = (local: string, name: string | null): void => void out.push({ what: 'import', scope, local, from, name });
      if (clause?.name !== undefined) take(clause.name.text, 'default');
      const bindings = clause?.namedBindings;
      if (bindings === undefined) return;
      if (api.isNamespaceImport(bindings)) take(bindings.name.text, null);
      else for (const element of bindings.elements) take(element.name.text, (element.propertyName ?? element.name).text);
    } else if (api.isImportEqualsDeclaration(statement)) {
      const reference = statement.moduleReference;
      const local = statement.name.text;
      if (api.isExternalModuleReference(reference) && api.isStringLiteral(reference.expression)) {
        out.push({ what: 'import', scope, local, from: reference.expression.text, name: null });
        if (has(statement, api.ModifierFlags.Export)) out.push({ what: 'export', scope, from: null, names: [{ local, exported: local }], namespace: null });
      }
    } else if (api.isExportAssignment(statement)) {
      const target = namesOf(statement.expression);
      if (target === null) return;
      if (statement.isExportEquals === true) out.push({ what: 'assign', scope, target });
      else out.push({ what: 'export', scope, from: null, names: [{ local: target.join('.'), exported: 'default' }], namespace: null });
    } else if (api.isExportDeclaration(statement)) {
      const specifier = statement.moduleSpecifier;
      const from = specifier !== undefined && api.isStringLiteral(specifier) ? specifier.text : null;
      const clause = statement.exportClause;
      if (clause === undefined) out.push({ what: 'export', scope, from, names: null, namespace: null });
      else if (api.isNamespaceExport(clause)) out.push({ what: 'export', scope, from, names: null, namespace: clause.name.text });
      else {
        const names = clause.elements.map((element) => ({ local: (element.propertyName ?? element.name).text, exported: element.name.text }));
        out.push({ what: 'export', scope, from, names, namespace: null });
      }
    }
  };

  const walk = (statements: ts.NodeArray<ts.Statement>, scope: string | null, prefix: readonly string[], depth: number): void => {
    for (const statement of statements) {
      // Inside a namespace an import or export is local shorthand, not something the module hands out.
      if (prefix.length === 0) link(statement, scope);
      if (api.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          const name = nameOf(declaration.name);
          if (name === null) continue;
          const type = declaration.type;
          const typeName = type !== undefined && api.isTypeReferenceNode(type) ? type.typeName.getText(source) : null;
          add(declaration, scope, [...prefix, name], 'variable', typeName, statement);
          if (type !== undefined && api.isTypeLiteralNode(type)) members(type.members, scope, [...prefix, name], false);
        }
      } else if (api.isFunctionDeclaration(statement)) {
        const name = declaredName(statement);
        if (name !== null) add(statement, scope, [...prefix, name], 'function');
      } else if (api.isClassDeclaration(statement) || api.isInterfaceDeclaration(statement)) {
        const name = declaredName(statement);
        if (name === null) continue;
        add(statement, scope, [...prefix, name], api.isClassDeclaration(statement) ? 'class' : 'interface');
        members(statement.members, scope, [...prefix, name], true);
      } else if (api.isTypeAliasDeclaration(statement)) {
        const name = nameOf(statement.name);
        if (name === null) continue;
        add(statement, scope, [...prefix, name], 'type');
        if (api.isTypeLiteralNode(statement.type)) members(statement.type.members, scope, [...prefix, name], true);
      } else if (api.isEnumDeclaration(statement)) {
        const name = nameOf(statement.name);
        if (name === null) continue;
        add(statement, scope, [...prefix, name], 'enum');
        for (const member of statement.members) {
          const memberName = nameOf(member.name);
          if (memberName !== null) add(member, scope, [...prefix, name, memberName], 'property');
        }
      } else if (api.isModuleDeclaration(statement) && depth < MAX_DEPTH) {
        moduleDeclaration(statement, scope, prefix, depth);
      }
    }
  };

  const moduleDeclaration = (node: ts.ModuleDeclaration, scope: string | null, prefix: readonly string[], depth: number): void => {
    let inner = scope;
    let path = prefix;
    if (api.isStringLiteral(node.name)) {
      inner = node.name.text;
      path = [];
      add(node, inner, path, 'module');
    } else if ((node.flags & api.NodeFlags.GlobalAugmentation) !== 0) {
      inner = null;
      path = [];
    } else {
      const name = nameOf(node.name);
      if (name === null) return;
      path = [...prefix, name];
      add(node, inner, path, 'namespace');
    }
    const body = node.body;
    if (body === undefined) return;
    if (api.isModuleBlock(body)) walk(body.statements, inner, path, depth + 1);
    else if (api.isModuleDeclaration(body)) moduleDeclaration(body, inner, path, depth + 1);
  };

  // A file with an import or an export at its top is a module: what it declares there is its own, not global.
  const isModule = source.statements.some(
    (statement) =>
      api.isImportDeclaration(statement) ||
      api.isExportDeclaration(statement) ||
      api.isExportAssignment(statement) ||
      (api.isImportEqualsDeclaration(statement) && api.isExternalModuleReference(statement.moduleReference)) ||
      (api.canHaveModifiers(statement) && (api.getModifiers(statement) ?? []).some((modifier) => modifier.kind === api.SyntaxKind.ExportKeyword)),
  );
  walk(source.statements, isModule ? '' : null, [], 0);
  return out;
}

const INSTANCE: ReadonlySet<ApiKind> = new Set(['instance_method', 'instance_property']);
const TYPE_ONLY: ReadonlySet<ApiKind> = new Set(['interface', 'type', 'namespace', 'module']);

/** The instance members of a list, by the path of the type that has them. */
export function membersByType(items: readonly Placed[]): ReadonlyMap<string, readonly Placed[]> {
  const out = new Map<string, Placed[]>();
  for (const item of items) {
    if (!INSTANCE.has(item.api.kind)) continue;
    const type = item.path.slice(0, -1).join('.');
    const list = out.get(type);
    if (list === undefined) out.set(type, [item]);
    else list.push(item);
  }
  return out;
}

/**
 * The items, and the members each variable has through its type: `declare var Gear: GearConstructor` makes `Gear.make`.
 * A type is looked for beside the variable and then from the top, in each index in turn.
 */
export function withStatics(items: readonly Placed[], indexes: readonly ReadonlyMap<string, readonly Placed[]>[]): Placed[] {
  const out = [...items];
  for (const item of items) {
    const typeName = item.api.typeName;
    if (typeName === null) continue;
    const names = [[...item.path.slice(0, -1), typeName].join('.'), typeName];
    const found = indexes.flatMap((index) => names.map((name) => index.get(name))).find((list) => list !== undefined);
    for (const member of found ?? []) {
      if (out.length >= MAX_ITEMS) return out;
      const kind = member.api.kind === 'instance_method' ? 'method' : 'property';
      out.push({ path: [...item.path, member.path.at(-1)!], api: { ...member.api, kind, typeName: null }, sourceUrl: member.sourceUrl });
    }
  }
  return out;
}

/** The tag's first paragraph as one line without markup (D-31). */
function oneLine(note: string): string | null {
  const line = note
    .split(/\n\s*\n/, 1)[0]!
    .replace(/\{@link(?:code|plain)?\s+([^}\s|]+)(?:\s*\|)?\s*([^}]*)\}/g, (_, target: string, label: string) => label.trim() || target)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return line === '' ? null : line.slice(0, MAX_NOTE);
}

/** `check` is a cue only before "instead", which `namedIn` looks for. */
const CUE = new RegExp(
  String.raw`\b(use|using|replaced (?:by|with)|superseded by|prefer|in favou?r of|switch to|migrate to|check)\b:?\s+${WORDS}`,
  'gi',
);
const INSTEAD = /^[^.;]*?\sinstead\b/i;
const NEGATED = /\b(?:not|never|don't|cannot|avoid)\s+$/i;
/** A name right after the cue: a link, a code span, or a bare name that the sentence does not go on from. */
const NAMED =
  /^(?:\{@link(?:code|plain)?\s+([^}\s|]+)[^}]*\}|`([^`]+)`|(?:new\s+)?\.?([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)(?=\s*(?:$|\(|[.,;:!)](?:\s|$)|(?:instead|or|rather)\b)))/;

/** The names a note says to use instead. */
function namedIn(note: string): string[] {
  const text = note.replace(/\s+/g, ' ');
  const out: string[] = [];
  for (const cue of text.matchAll(CUE)) {
    if (NEGATED.test(text.slice(0, cue.index))) continue;
    const rest = text.slice(cue.index + cue[0].length);
    const match = NAMED.exec(rest);
    const written = match?.[1] ?? match?.[2] ?? match?.[3];
    if (written === undefined || (cue[1]?.toLowerCase() === 'check' && !INSTEAD.test(rest.slice(match?.[0].length)))) continue;
    const name = /^(?:new\s+)?\.?([A-Za-z_$][\w$.#]*)(?=$|[(<])/.exec(written)?.[1];
    if (name !== undefined) out.push(name.replaceAll('#', '.').replace('.prototype.', '.'));
  }
  return out;
}

const keyOf = (prefix: string, path: readonly string[]): string => (path.length === 0 ? prefix : `${prefix}#${path.join('.')}`);

/** The key of the API the note names, when such an API is declared: beside the marked one first, then from the top. */
function replacementFor(note: string, prefix: string, path: readonly string[], known: ReadonlyMap<string, unknown>): string | null {
  const own = keyOf(prefix, path);
  const moduleName = prefix.replace(/^node:/, '');
  for (const name of namedIn(note)) {
    const parts = name.split('.');
    const tries = [keyOf(prefix, [...path.slice(0, -1), ...parts]), keyOf(prefix, parts)];
    if (parts.length > 1 && parts[0] === moduleName) tries.push(keyOf(prefix, parts.slice(1)));
    const found = tries.find((key) => key !== own && known.has(key));
    if (found !== undefined) return found;
  }
  return null;
}

/**
 * One row per key, sorted by key. A name with several declarations is deprecated only when every declaration that gives
 * it a value is marked, so that one marked overload does not mark the whole API.
 */
export function rowsOf(scopes: readonly Scope[]): SdkSymbolRow[] {
  const groups = new Map<string, { readonly prefix: string; readonly items: Placed[] }>();
  for (const { prefix, items } of scopes) {
    for (const item of items) {
      const key = keyOf(prefix, item.path);
      const group = groups.get(key);
      if (group === undefined) groups.set(key, { prefix, items: [item] });
      else group.items.push(item);
    }
  }

  const rows: SdkSymbolRow[] = [];
  for (const [key, { prefix, items }] of groups) {
    // A member of the value and a member of its instances share a key: the value's is the one a name reaches.
    const onValue = items.filter((item) => !INSTANCE.has(item.api.kind));
    const reached = onValue.length > 0 ? onValue : items;
    const values = reached.filter((item) => !TYPE_ONLY.has(item.api.kind));
    const basis = values.length > 0 ? values : reached;
    const marked = basis.filter((item) => item.api.deprecated !== null);
    // An augmentation of a marked module carries no mark of its own, so one mark is enough for a module.
    const deprecated = marked.length > 0 && (marked.length === basis.length || basis[0]!.api.kind === 'module');
    const shown = deprecated ? marked[0]! : basis[0]!;
    const note = deprecated ? (marked.map((item) => item.api.deprecated?.note ?? null).find((text) => text !== null) ?? null) : null;
    rows.push({
      key,
      kind: shown.api.kind,
      declaration: shown.api.declaration,
      stability: deprecated ? '0' : null,
      stabilityFrom: deprecated ? 'own' : null,
      note: note === null ? null : oneLine(note),
      replacement: note === null ? null : replacementFor(note, prefix, shown.path, groups),
      added: [],
      // The mark does not say in which version it was made, so no version is claimed.
      deprecated: [],
      removed: [],
      sourceUrl: shown.sourceUrl,
      privacyReason: null,
    });
  }
  return rows.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}
