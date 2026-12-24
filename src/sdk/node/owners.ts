/**
 * Which import a heading's receiver stands for (SDK-01; ADR 33, Proposed). Node's headings write a member as
 * `receiver.member`, where the receiver may be the module, an object the module exports, or a variable that stands for
 * an instance. Only the first two can be imported. The tables hold Atlas's own reading of the page and receiver names.
 */
export type Owner =
  | { readonly specifier: string; readonly path?: string }
  | { readonly global: true }
  | { readonly instance: true };

/** Pages whose members are members of the global object. */
const GLOBAL_PAGES: ReadonlySet<string> = new Set(['errors', 'globals']);

/** Pages that are about no module of their own name: guides, the command line, and objects no import gives. */
const NO_MODULE_PAGES: ReadonlySet<string> = new Set([
  'addons',
  'cli',
  'debugger',
  'deprecations',
  'documentation',
  'embedding',
  'environment_variables',
  'esm',
  'intl',
  'modules',
  'n-api',
  'packages',
  'permissions',
  'report',
  'synopsis',
  'typescript',
  'webcrypto',
]);

/** Pages whose module has another name than the page. A `secondary` page adds to a module that has a page of its own. */
const RENAMED_PAGES: ReadonlyMap<string, { readonly specifier: string; readonly secondary?: true }> = new Map([
  ['async_context', { specifier: 'async_hooks', secondary: true }],
  ['single-executable-applications', { specifier: 'sea' }],
  ['stream_iter', { specifier: 'stream/iter' }],
  ['tracing', { specifier: 'trace_events' }],
  ['webstreams', { specifier: 'stream/web' }],
]);

/** Receivers that mean the same module on every page. */
const ANY_PAGE: ReadonlyMap<string, string> = new Map([
  ['process', 'process'],
  ['streamConsumers', 'stream/consumers'],
]);

/** Per page, receivers that are objects a module exports: the specifier, and the object's path in that module. */
const EXPORTED_OBJECTS: ReadonlyMap<string, ReadonlyMap<string, { readonly specifier: string; readonly path: string }>> = new Map([
  ['perf_hooks', new Map([['performance', { specifier: 'perf_hooks', path: 'performance' }]])],
  ['permissions', new Map([['permission', { specifier: 'process', path: 'permission' }]])],
  ['test', new Map(['describe', 'it', 'mock', 'suite', 'test'].map((name) => [name, { specifier: 'test', path: name }]))],
  ['v8', new Map([['promiseHooks', { specifier: 'v8', path: 'promiseHooks' }]])],
]);

/**
 * Objects a module exports that are modules of their own, as the start of their members' keys and of the same keys in the
 * part's module. Both spellings name one API, and its one key is the second.
 */
const PARTS: ReadonlyMap<string, string> = new Map([['node:util#types.', 'node:util/types#']]);

/** `key` as the part's own module spells it, when it is a member of such a part. */
export function partKey(key: string): string {
  for (const [start, part] of PARTS) if (key.startsWith(start)) return `${part}${key.slice(start.length)}`;
  return key;
}

const MODULE_NAME = /^[A-Za-z][A-Za-z0-9_]*(?:\/[A-Za-z0-9_]+)*$/;

export type Page =
  | { readonly specifier: string; readonly secondary: boolean }
  | { readonly global: true }
  | { readonly none: true };

/** What the page `doc/api/<stem>.md` is about. A page not listed is about the module of its own name. */
export function pageOf(stem: string): Page {
  if (GLOBAL_PAGES.has(stem)) return { global: true };
  if (NO_MODULE_PAGES.has(stem)) return { none: true };
  const renamed = RENAMED_PAGES.get(stem);
  if (renamed !== undefined) return { specifier: renamed.specifier, secondary: renamed.secondary === true };
  return MODULE_NAME.test(stem) ? { specifier: stem, secondary: false } : { none: true };
}

/** The owner of a heading on page `page`; `receiver` is the name before the first dot, or empty for a bare heading. */
export function ownerOf(receiver: string, page: string): Owner {
  const about = pageOf(page);
  if (receiver === '') {
    if ('global' in about) return { global: true };
    return 'specifier' in about ? { specifier: about.specifier } : { instance: true };
  }
  // The loader's members are members of the global `require`.
  if (receiver === 'require' && page === 'modules') return { global: true };
  const anywhere = ANY_PAGE.get(receiver);
  if (anywhere !== undefined) return { specifier: anywhere };
  const exported = EXPORTED_OBJECTS.get(page)?.get(receiver);
  if (exported !== undefined) return exported;
  if ('specifier' in about) {
    if (receiver === about.specifier) return { specifier: about.specifier };
    if (receiver === `${about.specifier}Promises`) return { specifier: `${about.specifier}/promises` };
  }
  return { instance: true };
}
