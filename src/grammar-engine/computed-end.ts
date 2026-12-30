/**
 * The fixed end of a computed load: the name of the file or folder that the path of `require(expr)` or `import(expr)` is
 * certain to end in. The engine puts it on the capture `import.computed`, since only the tree can tell it.
 *
 * A reader of the facts uses it to say that a load cannot take some file. So each doubt gives none. The rules are those of
 * the ECMAScript grammars (javascript and typescript); a tree with other node names gives none.
 *
 * A name is given for:
 * - text, a template and `+`, where a `/` is known before the last part. Where nothing says that the text is a path and no
 *   package name, the last part also needs the extension of a file that can be loaded;
 * - `path.join` and `path.resolve` of the Node module, and `require.resolve`, around such a part;
 * - a `const` that is the only declaration of its name that the load can see, with such a value.
 */
import type { Node } from 'web-tree-sitter';

/** What is known of a string: how it ends. */
interface End {
  /** The last characters that are known. */
  readonly tail: string;
  /** True when `tail` is all of the string. */
  readonly whole: boolean;
  /** True when the string is a path for certain, so that no package has it as a name. */
  readonly anchored: boolean;
}

const ANY: End = { tail: '', whole: false, anchored: false };
const DIRECTORY: End = { tail: '', whole: false, anchored: true };

/** How deep a value is followed, and how long a known tail can be. Text of a repository is not trusted. */
const DEPTH = 32;
const LONGEST = 4096;

/** The extensions of the files that a load can name. */
const EXTENSION = /\.(?:[cm]?[jt]sx?|json|node)$/i;
const PATH_MODULES: ReadonlySet<string> = new Set(['path', 'node:path']);
const PATH_MEMBERS: ReadonlySet<string> = new Set(['join', 'resolve', 'dirname']);
/** Nodes that give the value of the expression inside them. */
const WRAPPERS: ReadonlySet<string> = new Set(['parenthesized_expression', 'as_expression', 'satisfies_expression', 'non_null_expression']);
const FUNCTIONS: ReadonlySet<string> = new Set([
  'arrow_function',
  'function_declaration',
  'function_expression',
  'generator_function',
  'generator_function_declaration',
  'method_definition',
  'program',
]);
const BLOCKS: ReadonlySet<string> = new Set(['program', 'statement_block', 'switch_body', 'for_statement', 'for_in_statement']);
/** Declarations whose name is seen in the block around them. */
const NAMED_IN_BLOCK = [
  'function_declaration',
  'generator_function_declaration',
  'class_declaration',
  'abstract_class_declaration',
  'enum_declaration',
  'internal_module',
  'import_alias',
];
const BINDERS = [
  ...NAMED_IN_BLOCK,
  'variable_declarator',
  'formal_parameters',
  'arrow_function',
  'catch_clause',
  'for_in_statement',
  'function_expression',
  'generator_function',
  'class',
  'import_statement',
];
const NAMES = ['identifier', 'shorthand_property_identifier_pattern', 'type_identifier'];

/** One declaration of a name. */
interface Binding {
  /** The node in which the name is seen. */
  readonly scope: number;
  /** The value of a `const` that declares this name alone. */
  readonly value?: Node;
  /** What the name is of the Node module `path`. */
  readonly path?: 'module' | 'join' | 'resolve' | 'dirname';
}

const childrenOf = (node: Node): Node[] => node.namedChildren.filter((child): child is Node => child !== null && child.type !== 'comment');

/** The text of a literal without substitutions; null for any other node, and where the text has an escape. */
function literalOf(node: Node | null | undefined): string | null {
  if (node === null || node === undefined || (node.type !== 'string' && node.type !== 'template_string')) return null;
  const parts = childrenOf(node);
  return parts.every((part) => part.type === 'string_fragment') ? parts.map((part) => part.text).join('') : null;
}

/** True when `node` loads the Node module `path`. */
function isPathModule(node: Node | null | undefined): boolean {
  if (node?.type !== 'call_expression' || node.childForFieldName('function')?.text !== 'require') return false;
  const args = node.childForFieldName('arguments');
  return args !== null && PATH_MODULES.has(literalOf(childrenOf(args)[0]) ?? '');
}

function scopeAround(node: Node, scopes: ReadonlySet<string>): number {
  let at = node.parent;
  while (at !== null && at.parent !== null && !scopes.has(at.type)) at = at.parent;
  return (at ?? node).id;
}

const member = (name: string): Binding['path'] => (PATH_MEMBERS.has(name) ? (name as 'join' | 'resolve' | 'dirname') : undefined);

/** Every declaration of the tree, by name. */
function bindingsOf(root: Node): ReadonlyMap<string, readonly Binding[]> {
  const found = new Map<string, Binding[]>();
  const add = (name: string, binding: Binding): void => {
    const list = found.get(name);
    if (list === undefined) found.set(name, [binding]);
    else list.push(binding);
  };
  /** Every name in a pattern. A name of a default value is taken too, which only adds doubt. */
  const addAll = (pattern: Node | null, scope: number): void => {
    if (pattern === null) return;
    if (NAMES.includes(pattern.type)) add(pattern.text, { scope });
    for (const inside of pattern.descendantsOfType(NAMES)) if (inside !== null && inside.id !== pattern.id) add(inside.text, { scope });
  };

  const declarator = (node: Node): void => {
    const name = node.childForFieldName('name');
    const value = node.childForFieldName('value');
    const declaration = node.parent;
    if (name === null || declaration === null) return;
    const isConst = declaration.type === 'lexical_declaration' && declaration.child(0)?.type === 'const';
    const scope = scopeAround(declaration, declaration.type === 'variable_declaration' ? FUNCTIONS : BLOCKS);
    if (name.type === 'identifier') {
      add(name.text, { scope, ...(isConst && value !== null ? { value, ...(isPathModule(value) ? { path: 'module' as const } : {}) } : {}) });
      return;
    }
    // `const { join, resolve: at } = require('path')`.
    if (name.type === 'object_pattern' && isConst && isPathModule(value)) {
      for (const part of childrenOf(name)) {
        if (part.type === 'shorthand_property_identifier_pattern') add(part.text, { scope, path: member(part.text) });
        else if (part.type === 'pair_pattern' && part.childForFieldName('value')?.type === 'identifier') {
          add(part.childForFieldName('value')!.text, { scope, path: member(part.childForFieldName('key')?.text ?? '') });
        } else addAll(part, scope);
      }
      return;
    }
    addAll(name, scope);
  };

  const imported = (node: Node): void => {
    const scope = scopeAround(node, BLOCKS);
    const source = node.childForFieldName('source');
    const clause = childrenOf(node).find((child) => child.type === 'import_clause');
    const required = childrenOf(node).find((child) => child.type === 'import_require_clause');
    if (required !== undefined) {
      const [name] = childrenOf(required);
      const module = PATH_MODULES.has(literalOf(required.childForFieldName('source')) ?? '');
      if (name !== undefined) add(name.text, { scope, ...(module ? { path: 'module' } : {}) });
      return;
    }
    if (clause === undefined) return;
    const module = PATH_MODULES.has(literalOf(source) ?? '');
    const whole: Binding = { scope, ...(module ? { path: 'module' } : {}) };
    for (const part of childrenOf(clause)) {
      if (part.type === 'identifier') add(part.text, whole);
      else if (part.type === 'namespace_import') for (const name of childrenOf(part)) add(name.text, whole);
      else {
        for (const specifier of childrenOf(part)) {
          const name = specifier.childForFieldName('name');
          const local = specifier.childForFieldName('alias') ?? name;
          if (local !== null) add(local.text, { scope, ...(module ? { path: member(name?.text ?? '') } : {}) });
        }
      }
    }
  };

  for (const node of root.descendantsOfType(BINDERS)) {
    if (node === null) continue;
    if (node.type === 'variable_declarator') declarator(node);
    else if (node.type === 'import_statement') imported(node);
    else if (node.type === 'formal_parameters') {
      for (const parameter of childrenOf(node)) addAll(parameter.childForFieldName('pattern') ?? parameter.childForFieldName('left') ?? parameter, node.parent?.id ?? node.id);
    } else if (node.type === 'arrow_function') addAll(node.childForFieldName('parameter'), node.id);
    else if (node.type === 'catch_clause') addAll(node.childForFieldName('parameter'), node.id);
    else if (node.type === 'for_in_statement') {
      const kind = node.childForFieldName('kind')?.type;
      if (kind !== undefined) addAll(node.childForFieldName('left'), kind === 'var' ? scopeAround(node, FUNCTIONS) : node.id);
    } else if (NAMED_IN_BLOCK.includes(node.type)) addAll(node.childForFieldName('name'), scopeAround(node, BLOCKS));
    else addAll(node.childForFieldName('name'), node.id);
  }
  return found;
}

/** `a + b`: the end is that of `b`, and also that of `a` where all of `b` is known. */
function joined(a: End, b: End): End {
  const anchored = a.anchored || (a.whole && a.tail === '' && b.anchored);
  if (!b.whole) return { tail: b.tail, whole: false, anchored };
  const tail = a.tail + b.tail;
  return tail.length > LONGEST ? ANY : { tail, whole: a.whole, anchored };
}

const textEnd = (text: string): End => ({ tail: text, whole: true, anchored: /^(?:\/|\.\.?(?:\/|$))/.test(text) });

/** The reader of one tree: the declarations are read once, and only where a value needs them. */
export function createEndReader(root: Node): (load: Node) => string | undefined {
  let bindings: ReadonlyMap<string, readonly Binding[]> | undefined;
  const values = new Map<number, End>();

  /** The declarations of `name` that `at` can see. */
  const seen = (name: string, at: Node): readonly Binding[] => {
    bindings ??= bindingsOf(root);
    const all = bindings.get(name) ?? [];
    if (all.length === 0) return all;
    const around = new Set<number>();
    for (let node: Node | null = at; node !== null; node = node.parent) around.add(node.id);
    return all.filter((binding) => around.has(binding.scope));
  };

  /** What `called` is of the Node module `path`. */
  const pathMember = (called: Node): Binding['path'] => {
    if (called.type === 'identifier') {
      const [binding, ...more] = seen(called.text, called);
      return more.length === 0 && binding?.path !== 'module' ? binding?.path : undefined;
    }
    if (called.type !== 'member_expression') return undefined;
    let object = called.childForFieldName('object');
    const name = called.childForFieldName('property')?.text ?? '';
    // `path.posix.join` and `path.win32.join` are the same.
    if (object?.type === 'member_expression' && /^(?:posix|win32)$/.test(object.childForFieldName('property')?.text ?? '')) {
      object = object.childForFieldName('object');
    }
    if (object?.type !== 'identifier') return undefined;
    const [binding, ...more] = seen(object.text, object);
    return more.length === 0 && binding?.path === 'module' ? member(name) : undefined;
  };

  const call = (node: Node, depth: number): End => {
    const called = node.childForFieldName('function');
    const list = node.childForFieldName('arguments');
    if (called === null || list?.type !== 'arguments') return ANY;
    const args = childrenOf(list);
    const first = args[0];
    if (called.text === 'require.resolve') return first === undefined ? ANY : endOf(first, depth);
    if (called.text === 'process.cwd') return DIRECTORY;
    const of = pathMember(called);
    if (of === 'dirname') return DIRECTORY;
    const last = args.at(-1);
    if (of === undefined || first === undefined || last === undefined || args.some((arg) => arg.type === 'spread_element')) return ANY;
    const anchored = of === 'resolve' || endOf(first, depth).anchored;
    const end = endOf(last, depth);
    // The call puts a `/` before its last part, so that part is a whole name where all of it is known.
    const tail = end.tail.includes('/') ? end.tail : end.whole ? `/${end.tail}` : '';
    return { tail, whole: false, anchored };
  };

  const variable = (node: Node, depth: number): End => {
    const [binding, ...more] = seen(node.text, node);
    if (binding === undefined) return node.text === '__dirname' || node.text === '__filename' ? DIRECTORY : ANY;
    const value = more.length === 0 ? binding.value : undefined;
    if (value === undefined) return ANY;
    let end = values.get(value.id);
    if (end === undefined) {
      values.set(value.id, ANY); // a value that leads back to itself says nothing
      end = endOf(value, depth);
      values.set(value.id, end);
    }
    return end;
  };

  const endOf = (node: Node, depth: number): End => {
    if (depth > DEPTH) return ANY;
    switch (node.type) {
      case 'string':
      case 'template_string': {
        let end = textEnd('');
        for (const part of childrenOf(node)) {
          if (part.type === 'string_fragment') end = joined(end, textEnd(part.text));
          else if (part.type === 'template_substitution') {
            const [inside] = childrenOf(part);
            end = joined(end, inside === undefined ? ANY : endOf(inside, depth + 1));
          } else return ANY; // an escape: what it stands for is not read
        }
        return end;
      }
      case 'binary_expression': {
        const left = node.childForFieldName('left');
        const right = node.childForFieldName('right');
        if (left === null || right === null || node.childForFieldName('operator')?.type !== '+') return ANY;
        return joined(endOf(left, depth + 1), endOf(right, depth + 1));
      }
      case 'call_expression':
        return call(node, depth + 1);
      case 'identifier':
        return variable(node, depth + 1);
      default: {
        const [inside] = WRAPPERS.has(node.type) ? childrenOf(node) : [];
        return inside === undefined || inside.type === 'sequence_expression' ? ANY : endOf(inside, depth + 1);
      }
    }
  };

  return (load) => {
    const list = load.childForFieldName('arguments');
    const [argument] = list === null ? [] : childrenOf(list);
    if (argument === undefined) return undefined;
    const { tail, whole, anchored } = endOf(argument, 0);
    const slash = tail.lastIndexOf('/');
    if (slash === -1) return undefined;
    const name = tail.slice(slash + 1);
    // A backslash separates parts on Windows, and `?`, `#` and `%` mean something else in the address of an `import()`.
    if (name === '' || name === '.' || name === '..' || /[\\?#%\0]/.test(name)) return undefined;
    if (!anchored && (whole || !EXTENSION.test(name))) return undefined;
    return name;
  };
}
