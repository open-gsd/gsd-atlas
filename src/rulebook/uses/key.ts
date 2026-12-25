/**
 * How one API is spelt as one key. The analyser spells a use with this and a hand-written rule or exception is read with
 * it, so that the two cannot drift apart.
 */
import { isBuiltin } from 'node:module';

/** The module of a key. A `#` at its start belongs to the specifier (`#internal/gear`). */
export function moduleOfKey(key: string): string {
  const hash = key.indexOf('#', 1);
  return hash === -1 ? key : key.slice(0, hash);
}

/**
 * What holds `key`, nearest first: `m#A.b` is held by `m#A`, which is held by the module `m`. No global is held by
 * `global`.
 */
export function holdersOfKey(key: string): readonly string[] {
  const holders: string[] = [];
  for (let rest = key; ; ) {
    const cut = Math.max(rest.lastIndexOf('#'), rest.lastIndexOf('.'));
    rest = rest.slice(0, Math.max(cut, 0));
    if (rest === '' || rest === 'global') return holders;
    holders.push(rest);
  }
}

/** The key of `members` of the module `specifier`. */
export function apiKey(specifier: string, members: readonly string[], isNodeModule: (specifier: string) => boolean): string {
  const node = isNodeModule(specifier);
  let module = node ? specifier.replace(/^node:/, '') : specifier;
  // The default export is the module itself.
  let rest = members[0] === 'default' ? members.slice(1) : members;
  // A part that is a module of its own is that module: `fs.promises.x` and `node:fs/promises#x` are one key, the second.
  if (node && rest.length > 1 && isNodeModule(`node:${module}/${rest[0] as string}`)) {
    module = `${module}/${rest[0] as string}`;
    rest = rest.slice(1);
  }
  const base = node ? `node:${module}` : module;
  return rest.length === 0 ? base : `${base}#${rest.join('.')}`;
}

/** `key` with the module of a Node module under its `node:` name, so that both ways of writing it are one. */
export function plainKey(key: string): string {
  const module = moduleOfKey(key);
  return isBuiltin(module) && !module.startsWith('node:') ? `node:${key}` : key;
}

/**
 * The key a use of what `written` names has: `written` is what a person spelt, in a rule or an exception. A lone member
 * that is a module of its own, such as `fs#promises` or `util#types`, is that part, since a member of it is read as one
 * of the part.
 */
export function foldKey(written: string): string {
  if (written.startsWith('global#')) {
    let members = written.slice('global#'.length).split('.');
    if (members.length > 1 && (members[0] === 'globalThis' || members[0] === 'global')) members = members.slice(1);
    return members[0] === 'process' ? apiKey('node:process', members.slice(1), isBuiltin) : `global#${members.join('.')}`;
  }
  const module = moduleOfKey(written);
  if (module === written) return plainKey(written);
  const members = written.slice(module.length + 1).split('.');
  if (isBuiltin(module) && members.length === 1) {
    const part = `node:${module.replace(/^node:/, '')}/${members[0] as string}`;
    if (isBuiltin(part)) return part;
  }
  // On its own, `default` names no more than it says: folding it away would name the whole module.
  if (members.join('.') === 'default') return plainKey(written);
  return apiKey(module, members, isBuiltin);
}

/**
 * Whether a use can have the key that `symbol` folds to. None is read as `lib#…`, which is the TypeScript library's own
 * spelling and only a module called `lib` would give, nor as the default export on its own, which is read as its module.
 */
export function canBeUsed(symbol: string): boolean {
  const key = foldKey(symbol);
  return !key.startsWith('lib#') && key.slice(moduleOfKey(key).length) !== '#default';
}
