/**
 * The Rulebook's own tree-sitter queries (RULE-05). They fill the `tags`, `refs` and `imports` slots of the built-in
 * grammars, which are loaded for judging with nothing else. The JavaScript grammar has no node for a type, so what only
 * TypeScript has is added for that grammar alone: a query naming a node its grammar lacks does not compile.
 *
 * A capture is named `<what>.<part>`. The parts of one match belong together; they are never paired by the nesting of
 * their spans.
 *
 * No pattern here may wait for a child that stands after one of any depth. The engine would keep that match open all the
 * way down, so a long chain such as `a.b.c.…` would cost the square of its length. That is why a member's object, its
 * property and its literal index are matched one by one, and joined by where they end.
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
  (import_clause (named_imports (import_specifier name: _ @import.name alias: (_)? @import.alias) @import.specifier))
  source: (string) @import.source) @import.statement

(export_statement source: (string) @export.source) @export.statement

(export_statement
  (export_clause (export_specifier name: _ @export.name) @export.specifier)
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

/** The expressions that can name an API: a load of a module, a member of something, `import.meta`, and what takes it apart. */
const REFS = `
(member_expression object: (_) @member.object) @member.node

(meta_property) @meta.node

(optional_chain) @member.optional

(new_expression constructor: (_) @made.class)

(call_expression function: (_) @called.class)

(subscript_expression object: (_) @member.object) @member.node

[(property_identifier) (private_property_identifier)] @property.name

("[" . [(string) (template_string)] @index.string . "]" @index.close)

(call_expression
  function: (identifier) @require.name
  arguments: (arguments . (string) @require.source)
  (#eq? @require.name "require")) @require.call

(call_expression function: (import) arguments: (arguments . (string) @dynamic.source)) @dynamic.call

(await_expression (_) @await.inner) @await.node

(parenthesized_expression . (_) @wrap.inner) @wrap.node

(parenthesized_expression . (comment) . (_) @wrap.inner) @wrap.node

(variable_declarator name: (_) @declarator.name value: (_) @declarator.value)

; A name that is only asked whether it holds a literal name.
(binary_expression left: (string) operator: "in" right: (identifier) @asked.in)

; A name that its declaration exports, which other files then hold.
(export_statement declaration: (_ (variable_declarator name: (identifier) @exported.name)))

(assignment_expression left: (object_pattern) @declarator.name right: (_) @declarator.value)

; An object pattern and what it holds are matched apart, and joined by where they stand: a pattern that looked for them
; among its children would stay open all the way down a deep one.
(object_pattern) @destructured.node

; One with a default is matched by this pattern and by the next.
(shorthand_property_identifier_pattern) @entry.name

(object_assignment_pattern left: (shorthand_property_identifier_pattern) @entry.name) @entry.defaulted

(pair_pattern key: (_) @entry.key value: (_) @entry.value)

; A pattern with a rest takes more than the names it shows. Only the rest of an object pattern stands before a brace.
((rest_pattern) @open.rest . "}")

((rest_pattern) @open.rest . (comment)+ . "}")

(assignment_pattern left: (_) @default.left) @default.node

[(identifier) (shorthand_property_identifier)] @name.node

(assignment_expression left: (_) @written.node)

(array_pattern [(member_expression) (subscript_expression)] @target.node)

(rest_pattern [(member_expression) (subscript_expression)] @target.node)

(pair_pattern value: [(member_expression) (subscript_expression)] @target.node)

(assignment_pattern left: [(member_expression) (subscript_expression)] @target.node)

(for_in_statement left: [(member_expression) (subscript_expression)] @target.node)

(augmented_assignment_expression left: (_) @tested.node operator: ["&&=" "||=" "??="])

[(import_statement) (export_clause) (namespace_export)] @ignored.names

(ERROR) @error.node

(MISSING) @error.node
`;

/**
 * What can stand between a use and a test of it: the tests, the parts they guard and what cuts a guard off. A part that
 * stands after one of any depth is matched from the token before it, or joined to its node by where it ends.
 */
const GUARDS = `
(unary_expression operator: "!" argument: (_) @not.argument) @not.node

(unary_expression operator: "typeof" argument: (_) @typeof.argument) @typeof.node

(binary_expression left: (_) @binary.left) @binary.node

; The operators that join tests, and those that compare one side with the other.
["&&" "||" "??" "in" "===" "!==" "==" "!=" "<" ">" "<=" ">=" "instanceof"] @logic.token

(["&&" "||" "??" "in" "===" "!==" "==" "!=" "<" ">" "<=" ">=" "instanceof" ":"] . (_) @after.token)

(["&&" "||" "??" "in" "===" "!==" "==" "!=" "<" ">" "<=" ">=" "instanceof" ":"] . (comment)+ . (_) @after.token)

(if_statement condition: (_) @if.test) @if.node

(if_statement consequence: (_) @if.then) @if.node

(else_clause (_) @else.body) @else.node

(ternary_expression condition: (_) @ternary.test) @ternary.node

(call_expression function: (_) @call.callee) @call.node

(["(" "," "===" "!==" "==" "!="] . (member_expression) @argument.node)

(string) @string.node

[
  (while_statement condition: (_) @loop.test)
  (for_statement condition: (_) @loop.test)
  (switch_statement value: (_) @loop.test)
] @loop.node

(try_statement body: (_) @try.body) @try.node

(catch_clause) @catch.node

[(return_statement) (throw_statement) (continue_statement) (break_statement)] @exit.node

([(return_statement) (throw_statement) (continue_statement) (break_statement)] . "}" @exit.close)

([(return_statement) (throw_statement) (continue_statement) (break_statement)] . (comment)+ . "}" @exit.close)

[(program) (statement_block) (switch_case) (switch_default)] @block.node

[(for_statement) (for_in_statement) (while_statement) (do_statement) (with_statement) (labeled_statement)] @holder.node

[(function_declaration) (generator_function_declaration)] @barrier.node

(arguments (_) @argument.each) @argument.list

[(number) (true) (false)] @number.node

(unary_expression operator: "-" argument: (number)) @number.node

; A function and what it gives back.

(function_expression) @function.node

(arrow_function body: (_) @returned.value) @function.node

(return_statement (_) @returned.value)

(switch_case value: (_) @case.value)

; The value of a property or of an assignment, which may ask whether a member is there.
(pair key: (property_identifier) @gives.name value: (_) @gives.value)

(assignment_expression right: (_) @gives.value)

; A property that an assignment or a shorthand writes, which may then hold the running version.
(assignment_expression left: (member_expression property: (property_identifier) @kept.name) right: (_) @kept.value)

(object (shorthand_property_identifier) @kept.short)

; What holds such a property: an object that is written, or a class, whose own \`this\` it is.
(object) @object.node

(class_body) @class.body

(class_declaration name: (_) @class.name body: (_) @class.named)

(this) @this.node

; An object that a property is given holds what is written in it, and is not that itself.
(pair value: (object) @bag.value)

; A call that is a statement, which may end the program.
(expression_statement (call_expression function: (_) @stop.callee)) @stop.node

(expression_statement (await_expression (call_expression function: (_) @stop.callee))) @stop.node

(augmented_assignment_expression left: (_) @fill.target operator: ["||=" "??="])

((expression_statement [(call_expression) (await_expression (call_expression))]) @last.statement . "}" @last.close)

((expression_statement [(call_expression) (await_expression (call_expression))]) @last.statement . (comment)+ . "}" @last.close)

; A name that an assignment gives a value.
(assignment_expression left: (identifier) @assigned.name right: (_) @assigned.value)

; A list, and a set or a map, whose methods ask what it holds.
(array) @held.value

((new_expression constructor: (identifier) @held.made) @held.value
  (#match? @held.made "^(Weak)?(Set|Map)$"))

; A value that only holds what is written in it, which a declarator or a call is given.
(variable_declarator value: [(object) (array) (template_string)] @bag.value)

(arguments . [(object) (array) (template_string)] @bag.value)

(arguments "," . [(object) (array) (template_string)] @bag.value)
`;

/** Every scope, and every place where a name is declared or given another value. */
const TAGS = `
[(statement_block) (for_statement) (for_in_statement) (switch_body) (catch_clause) (class)] @scope.block

[
  (function_declaration)
  (function_expression)
  (generator_function_declaration)
  (generator_function)
  (arrow_function)
  (method_definition)
  (class_static_block)
] @scope.function

(function_declaration name: (_) @declare.name) @declare.node

(generator_function_declaration name: (_) @declare.name) @declare.node

(class_declaration name: (_) @declare.name) @declare.node

(function_expression name: (_) @self.name) @self.node

(generator_function name: (_) @self.name) @self.node

(class name: (_) @self.name) @self.node

(lexical_declaration (variable_declarator name: (_) @lexical.pattern))

(variable_declaration (variable_declarator name: (_) @var.pattern))

(formal_parameters) @param.pattern

(arrow_function parameter: (identifier) @param.pattern)

(catch_clause parameter: (_) @lexical.pattern)

(for_in_statement kind: "var" left: (_) @var.pattern)

(for_in_statement kind: ["let" "const"] left: (_) @lexical.pattern)

(for_in_statement !kind left: (_) @assign.pattern)

(assignment_expression left: (_) @assign.pattern)

(augmented_assignment_expression left: (_) @assign.pattern)

(update_expression argument: (_) @assign.pattern)

(shorthand_property_identifier_pattern) @leaf.name

(pair_pattern value: (identifier) @leaf.name)

(array_pattern (identifier) @leaf.name)

(rest_pattern (identifier) @leaf.name)

(assignment_pattern left: (identifier) @leaf.name)

(variable_declarator name: (identifier) @leaf.name)

(catch_clause parameter: (identifier) @leaf.name)

(arrow_function parameter: (identifier) @leaf.name)

(for_in_statement left: (identifier) @leaf.name)

(assignment_expression left: (identifier) @leaf.name)

(augmented_assignment_expression left: (identifier) @leaf.name)

(update_expression argument: (identifier) @leaf.name)
`;

const PLAIN_TAGS = `
(formal_parameters (identifier) @leaf.name)
`;

const TYPED_TAGS = `
[
  (function_signature)
  (method_signature)
  (abstract_method_signature)
  (function_type)
  (constructor_type)
  (call_signature)
  (construct_signature)
] @scope.function

(internal_module body: (statement_block) @scope.function)

(module body: (statement_block) @scope.function)

(function_signature name: (_) @declare.name) @declare.node

(abstract_class_declaration name: (_) @declare.name) @declare.node

(enum_declaration name: (_) @declare.name) @declare.node

(internal_module name: (identifier) @declare.name) @declare.node

(module name: (identifier) @declare.name) @declare.node

(import_alias . (identifier) @import.alias)

(required_parameter pattern: (identifier) @leaf.name)

(optional_parameter pattern: (identifier) @leaf.name)
`;

/** A closing tag names what its opening tag named already, and a small-letter tag names no binding. */
const PLAIN_REFS = `
(jsx_closing_element) @ignored.jsx

(jsx_opening_element name: (identifier) @tag.name)

(jsx_self_closing_element name: (identifier) @tag.name)

((optional_chain) @optional.chain . (arguments))

(field_definition property: (property_identifier) @gives.name value: (_) @gives.value)
`;

/** The wrappers that leave a value what it was, and the places that hold types, where no name is a use. */
const TYPED_REFS = `
; The member that a type takes of a name.
(nested_type_identifier module: (identifier) @qualified.module name: (type_identifier) @qualified.name)

; A name in a type, and one that an export clause gives on as it stands.
(type_identifier) @typed.name
(type_query (identifier) @typed.name)
(type_query (member_expression object: (identifier) @typed.name))
(nested_type_identifier module: (identifier) @typed.name)
(nested_type_identifier module: (_ object: (identifier) @typed.name))
(export_statement "type" (export_clause (export_specifier name: (_) @typed.name)))
(export_specifier "type" name: (_) @typed.name)
(export_specifier name: (_) @clause.name)

; A name that is given on as it stands, which may be a type as well as a value.
(export_statement value: (identifier) @handed.name)

(export_statement "=" (identifier) @handed.name)

(import_alias (identifier) @handed.name)

; The base class of a class that is only declared, which loads nothing.
(ambient_declaration (_ (class_heritage (extends_clause value: (identifier) @handed.name))))

[
  (type_annotation)
  (type_query)
  (type_arguments)
  (type_parameters)
  (type_alias_declaration)
  (interface_declaration)
  (implements_clause)
  (nested_type_identifier)
  (nested_identifier)
] @ignored.type

(non_null_expression . (_) @wrap.inner) @wrap.node

(non_null_expression . (comment) . (_) @wrap.inner) @wrap.node

(as_expression . (_) @wrap.inner) @wrap.node

(satisfies_expression . (_) @wrap.inner) @wrap.node

; A type assertion in angle brackets. The value is its last part, after the type and any comment.
(type_assertion (_) @wrap.inner .) @wrap.node

("?." @optional.chain . (arguments))

(public_field_definition name: (property_identifier) @gives.name value: (_) @gives.value)
`;

/**
 * What is asked besides of a file that names `createRequire` or calls `import()`, and of no other, since a match of every
 * call is work: what each call calls and is given. The two are joined by where both end, since a pattern that began at the
 * call would wait for what it is given below a chain of any length.
 */
const CALLS = `
(call_expression function: (_) @invoked.callee) @invoked.node
`;

/** A literal first may make a load where `createRequire` gave what is called. */
const CREATED = `
(arguments . (string) @given.source) @given.arguments
`;

/** A function or a name after a comma takes a failure for `.then`, and a function that `.then` is given names the module. */
const THENS = `
(arguments "," . [(arrow_function) (function_expression) (identifier) (member_expression) (call_expression)] @second.argument) @second.arguments

(arguments . (arrow_function parameter: (identifier) @first.param)) @first.arguments
`;

/** A list may be one that is waited for, and a pattern takes it apart by position. */
const LISTS = `
(arguments . (array (_) @list.element)) @list.arguments

(array_pattern (_) @slot.element) @slot.pattern

(array_pattern "," @slot.comma) @slot.pattern
`;

const PLAIN_THENS = `
(arguments . [
    (arrow_function parameters: (formal_parameters . (_) @first.param))
    (function_expression parameters: (formal_parameters . (_) @first.param))
]) @first.arguments
`;

const TYPED_THENS = `
(arguments . [
    (arrow_function parameters: (formal_parameters . [(required_parameter pattern: (_) @first.param) (optional_parameter pattern: (_) @first.param)]))
    (function_expression parameters: (formal_parameters . [(required_parameter pattern: (_) @first.param) (optional_parameter pattern: (_) @first.param)]))
]) @first.arguments
`;

/**
 * Asked of a TypeScript file that calls `import()`: the places of a type that no node of the grammar says is one, as what
 * stands after `as`. After `typeof` or `<` an `import()` is a type too, also where the grammar reads the type arguments of
 * a call as comparisons: as a value, a promise there would mean nothing.
 */
const TYPED_TYPES = `
(["as" "satisfies"] . (_) @ignored.type)

(["as" "satisfies"] . (comment)+ . (_) @ignored.type)

[(type_predicate) (asserts)] @ignored.type

(["typeof" "<"] . (_) @lead.type)

(["typeof" "<"] . (comment)+ . (_) @lead.type)
`;

export interface UseQueries {
  readonly tags: string;
  readonly refs: string;
  readonly imports: string;
}

/**
 * The ways of loading that a text may use, as far as its words say. Each asks for queries of its own, so that a file pays
 * for no more than its words call for. `takes`, `thens` and `lists` are of a file that calls `import()`, which `imports`
 * says: something takes a promise on, `.then` does, and `Promise.all`, `allSettled` or `any` waits for a list.
 */
export interface Ways {
  readonly creates: boolean;
  readonly imports: boolean;
  readonly takes: boolean;
  readonly thens: boolean;
  readonly lists: boolean;
}

export function waysOf(content: string): Ways {
  // The call on one line, also with a comment before its bracket: the word at the end of a line of prose is no call.
  const imports = /\bimport[ \t]*(\(|\/\*)/.test(content);
  return {
    creates: content.includes('createRequire'),
    imports,
    takes: imports && /\.\s*(then|catch|finally)\b/.test(content),
    thens: imports && /\.\s*then\b/.test(content),
    lists: imports && /\bPromise\s*\.\s*(all|any)/.test(content),
  };
}

/** The queries of one language, for the ways that a text may load. */
export type Language = (ways: Ways) => UseQueries;

const language = (tags: string, refs: string, thenParameters: string, types: string, imports: string): Language => {
  return (ways) => {
    const { creates, takes, thens, lists } = ways;
    const calls = creates || takes || lists ? CALLS : '';
    const more = [calls, creates ? CREATED : '', thens ? THENS + thenParameters : '', lists ? LISTS : '', ways.imports ? types : ''].join('');
    return { tags, refs: refs + more + GUARDS, imports };
  };
};

export const USE_QUERIES: { readonly javascript: Language; readonly typescript: Language } = {
  javascript: language(TAGS + PLAIN_TAGS, REFS + PLAIN_REFS, PLAIN_THENS, '', IMPORTS),
  typescript: language(TAGS + TYPED_TAGS, REFS + TYPED_REFS, TYPED_THENS, TYPED_TYPES, IMPORTS + TYPED_IMPORTS),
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
