/**
 * The Rulebook's own tree-sitter queries (RULE-05). They fill the `tags`, `refs` and `imports` slots of the built-in
 * grammars, which are loaded for judging with nothing else. The JavaScript grammar has no node for a type, so what only
 * TypeScript has is added for that grammar alone: a query naming a node its grammar lacks does not compile.
 *
 * A capture is named `<what>.<part>`. The parts of one match belong together; they are never paired by the nesting of
 * their spans.
 */
import type { Capture } from '../../grammar-engine/index.ts';

/** Every `import` and `export … from`. A statement with no binding is matched by the first pattern of its kind alone. */
const IMPORTS = `
(import_statement source: (string) @import.source) @import.statement

(import_statement
  (import_clause (identifier) @import.default)
  source: (string) @import.source) @import.statement

(import_statement
  (import_clause (namespace_import (identifier) @import.namespace))
  source: (string) @import.source) @import.statement

(import_statement
  (import_clause (named_imports (import_specifier name: (_) @import.name alias: (_)? @import.alias) @import.specifier))
  source: (string) @import.source) @import.statement

(export_statement source: (string) @export.source) @export.statement

(export_statement
  (export_clause (export_specifier name: (_) @export.name) @export.specifier)
  source: (string) @export.source) @export.statement
`;

/** `type` before a statement or a specifier, and `import x = require("…")`. */
const TYPED_IMPORTS = `
(import_statement "type" @type.word) @type.import

(export_statement "type" @type.word) @type.export

(import_specifier "type" @type.word) @type.specifier

(export_specifier "type" @type.word) @type.specifier

(import_statement
  (import_require_clause (identifier) @equals.local source: (string) @equals.source)) @equals.statement
`;

/** The expressions that can name an API: a load of a module, a member of something, and what takes it apart. */
const REFS = `
(member_expression object: (_) @member.object property: (_) @member.property) @member.node

(subscript_expression object: (_) @member.object index: (string) @member.string) @member.node

(call_expression
  function: (identifier) @require.name
  arguments: (arguments . (string) @require.source)
  (#eq? @require.name "require")) @require.call

(call_expression function: (import) arguments: (arguments . (string) @dynamic.source)) @dynamic.call

(await_expression (_) @await.inner) @await.node

(parenthesized_expression (_) @wrap.inner) @wrap.node

(variable_declarator name: (_) @declarator.name value: (_) @declarator.value)

(object_pattern (shorthand_property_identifier_pattern) @entry.name) @entry.pattern

(object_pattern (object_assignment_pattern left: (shorthand_property_identifier_pattern) @entry.name)) @entry.pattern

(object_pattern (pair_pattern key: (_) @entry.key value: (_) @entry.value)) @entry.pattern

(assignment_pattern left: (_) @default.left) @default.node
`;

/** The wrappers that leave a value what it was. */
const TYPED_REFS = `
(non_null_expression (_) @wrap.inner) @wrap.node

(as_expression . (_) @wrap.inner) @wrap.node

(satisfies_expression . (_) @wrap.inner) @wrap.node
`;

export interface UseQueries {
  readonly refs: string;
  readonly imports: string;
}

export const USE_QUERIES: { readonly javascript: UseQueries; readonly typescript: UseQueries } = {
  javascript: { refs: REFS, imports: IMPORTS },
  typescript: { refs: REFS + TYPED_REFS, imports: IMPORTS + TYPED_IMPORTS },
};

/** The captures of one match, by name. */
export type Match = ReadonlyMap<string, Capture>;

export function matchesOf(captures: readonly Capture[]): readonly Match[] {
  const matches = new Map<string, Map<string, Capture>>();
  for (const capture of captures) {
    const id = `${capture.query}:${String(capture.match)}`;
    const match = matches.get(id);
    if (match === undefined) matches.set(id, new Map([[capture.name, capture]]));
    else match.set(capture.name, capture);
  }
  return [...matches.values()];
}
