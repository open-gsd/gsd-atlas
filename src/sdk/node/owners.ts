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

/**
 * Per page, receivers that are objects a module exports: the specifier, and the object's path in that module, which an
 * object that is the module itself does not have.
 */
const EXPORTED_OBJECTS: ReadonlyMap<string, ReadonlyMap<string, { readonly specifier: string; readonly path?: string }>> = new Map([
  ['perf_hooks', new Map([['performance', { specifier: 'perf_hooks', path: 'performance' }]])],
  ['permissions', new Map([['permission', { specifier: 'process', path: 'permission' }]])],
  ['test', new Map(['assert', 'describe', 'it', 'mock', 'snapshot', 'suite', 'test'].map((name) => [name, { specifier: 'test', path: name }]))],
  ['v8', new Map([['promiseHooks', { specifier: 'v8', path: 'promiseHooks' }]])],
  ['webstreams', new Map([['ReadableStream', { specifier: 'stream/web', path: 'ReadableStream' }]])],
  ['worker_threads', new Map([['worker', { specifier: 'worker_threads' }]])],
]);

/**
 * Objects a module exports that are modules of their own, as the start of their members' keys and of the same keys in the
 * part's module. Both spellings name one API, and its one key is the second.
 */
const PARTS: ReadonlyMap<string, string> = new Map([
  ['node:util#types.', 'node:util/types#'],
  ['node:path#posix.', 'node:path/posix#'],
  ['node:path#win32.', 'node:path/win32#'],
  ['node:assert#strict.', 'node:assert/strict#'],
]);

/**
 * The sections of a page, by their `name` in the document, that are about another module than the page's. What a section
 * says of its level and version is that module's.
 */
const SECTION_MODULES: ReadonlyMap<string, string> = new Map([
  // Its bare headings, such as a class or an object of constants, say the date of the promises module's.
  ['fs#promises_api', 'fs/promises'],
  ['inspector#promises_api', 'inspector/promises'],
  ['zlib#iterable_compression', 'zlib/iter'],
]);

export const sectionModule = (page: string, name: string): string | undefined => SECTION_MODULES.get(`${page}#${name}`);

/** A module that Node gives under another name too. */
export interface Mirror {
  readonly of: string;
  readonly as: string;
  /** Where the members of `of` stand under `as`, when not directly on it. The module itself is then not copied. */
  readonly under?: string;
  /** Members of `as` that are another member of `of` than the one of their name. */
  readonly takes?: ReadonlyMap<string, string>;
  /** Members of `of` that `as` does not share, nor what is below them. */
  readonly without?: readonly string[];
  /** `as` is a module that a section of the page of `of` is about: without that section there is none. */
  readonly section?: true;
}

export const MIRRORS: readonly Mirror[] = [
  { of: 'util', as: 'sys' },
  { of: 'util/types', as: 'sys', under: 'types.' },
  { of: 'path', as: 'path/posix' },
  { of: 'path', as: 'path/win32' },
  {
    of: 'assert',
    as: 'assert/strict',
    takes: new Map([
      ['equal', 'strictEqual'],
      ['notEqual', 'notStrictEqual'],
      ['deepEqual', 'deepStrictEqual'],
      ['notDeepEqual', 'notDeepStrictEqual'],
    ]),
  },
  // Its `Session` is a class of its own.
  { of: 'inspector', as: 'inspector/promises', section: true, without: ['Session'] },
  // These modules are one of their own exports, so that code writes their members on that export too. The export is not
  // written on itself, and `test` and `it` are both the export of their module.
  { of: 'events', as: 'events', under: 'EventEmitter.', without: ['EventEmitter'] },
  { of: 'module', as: 'module', under: 'Module.', without: ['Module'] },
  { of: 'stream', as: 'stream', under: 'Stream.', without: ['Stream'] },
  { of: 'test', as: 'test', under: 'test.', without: ['test', 'it'] },
  { of: 'test', as: 'test', under: 'it.', without: ['test', 'it'] },
];

/** A copy of only some of a module's members is tried first: `node:sys#types.x` is of `util/types`, not of `util`. */
const MIRRORS_NARROWEST_FIRST: readonly Mirror[] = [...MIRRORS].sort((a, b) => (b.under?.length ?? 0) - (a.under?.length ?? 0));

/**
 * The key that the rows of `key` are copied from, when `key` is of a module that is another one under a second name.
 * Null for every other key, and for what the second module does not share.
 */
export function originalOf(key: string): string | null {
  for (const { of, as, under, takes, without } of MIRRORS_NARROWEST_FIRST) {
    if (under === undefined && key === `node:${as}`) return `node:${of}`;
    const start = `node:${as}#${under ?? ''}`;
    if (!key.startsWith(start)) continue;
    const member = key.slice(start.length);
    const first = member.split(/[.#]/, 1)[0] as string;
    return without?.includes(first) === true ? null : `node:${of}#${takes?.get(first) ?? first}${member.slice(first.length)}`;
  }
  return null;
}

/** The objects whose members the instance members of a class are, by page and class. */
const CLASS_OBJECTS: ReadonlyMap<string, readonly string[]> = new Map([
  ['test#MockTracker', ['node:test#mock']],
  ['test#MockTimers', ['node:test#mock.timers']],
  ['webcrypto#Crypto', ['node:crypto#webcrypto', 'global#crypto']],
  ['webcrypto#SubtleCrypto', ['node:crypto#subtle', 'node:crypto#webcrypto.subtle', 'global#crypto.subtle']],
  ['worker_threads#LockManager', ['node:worker_threads#locks', 'global#navigator.locks']],
]);

export const keysOfObject = (page: string, className: string): readonly string[] => CLASS_OBJECTS.get(`${page}#${className}`) ?? [];

/**
 * The variables of a CommonJS module. The global object's page heads them as it heads a global, and they are none. The
 * loader has its row from its own page.
 */
const NO_GLOBALS: ReadonlySet<string> = new Set(['__dirname', '__filename', 'exports', 'module', 'require']);

export const isNoGlobal = (name: string): boolean => NO_GLOBALS.has(name);

/** The globals that are also the export of a module, with the key of that export, whose members are theirs. */
export const GLOBAL_OBJECTS: ReadonlyMap<string, string> = new Map(
  Object.entries({
    buffer: ['Blob', 'Buffer', 'File'],
    url: ['URL', 'URLSearchParams'],
    util: ['TextDecoder', 'TextEncoder'],
    perf_hooks: [
      'performance',
      'PerformanceEntry',
      'PerformanceMark',
      'PerformanceMeasure',
      'PerformanceObserver',
      'PerformanceObserverEntryList',
      'PerformanceResourceTiming',
    ],
    'stream/web': [
      'ByteLengthQueuingStrategy',
      'CompressionStream',
      'CountQueuingStrategy',
      'DecompressionStream',
      'ReadableByteStreamController',
      'ReadableStream',
      'ReadableStreamBYOBReader',
      'ReadableStreamBYOBRequest',
      'ReadableStreamDefaultController',
      'ReadableStreamDefaultReader',
      'TextDecoderStream',
      'TextEncoderStream',
      'TransformStream',
      'TransformStreamDefaultController',
      'WritableStream',
      'WritableStreamDefaultController',
      'WritableStreamDefaultWriter',
    ],
  }).flatMap(([module, names]) => names.map((name) => [name, `node:${module}#${name}`] as const)),
);

/** The classes whose static members are members of a global, by page and class. */
const STATIC_GLOBALS: ReadonlyMap<string, string> = new Map([['webcrypto#SubtleCrypto', 'global#SubtleCrypto']]);

export const staticsOf = (page: string, className: string): string | undefined => STATIC_GLOBALS.get(`${page}#${className}`);

/** Per page, the object whose name some bare headings have lost, and those headings. */
const LOST_PREFIXES: ReadonlyMap<string, { readonly object: string; readonly names: ReadonlySet<string> }> = new Map([
  [
    'inspector',
    {
      object: 'DOMStorage',
      names: new Set(['domStorageItemAdded', 'domStorageItemRemoved', 'domStorageItemUpdated', 'domStorageItemsCleared', 'registerStorage']),
    },
  ],
  [
    'process',
    {
      object: 'features',
      names: new Set([
        'cached_builtins',
        'debug',
        'inspector',
        'ipv6',
        'openssl_is_boringssl',
        'require_module',
        'tls',
        'tls_alpn',
        'tls_ocsp',
        'tls_sni',
        'typescript',
        'uv',
      ]),
    },
  ],
]);

export function objectOfLostPrefix(page: string, name: string): string | undefined {
  const lost = LOST_PREFIXES.get(page);
  return lost?.names.has(name) === true ? lost.object : undefined;
}

/** `key` as the part's own module spells it, when it is a member of such a part. */
export function partKey(key: string): string {
  for (const [start, part] of PARTS) if (key.startsWith(start)) return `${part}${key.slice(start.length)}`;
  return key;
}

/**
 * The objects of a file, by the page that describes each. No import gives them: code reaches `import.meta` by words of
 * the language, and `module` by a name of the scope of a CommonJS module. `names` are what a heading calls the object,
 * and `bare` the headings of its members that leave that name out.
 */
const FILE_OBJECTS: ReadonlyMap<string, { readonly object: string; readonly names: readonly string[]; readonly bare: ReadonlySet<string> }> = new Map([
  ['esm', { object: 'global#import.meta', names: ['import.meta', 'meta'], bare: new Set<string>() }],
  [
    'modules',
    {
      object: 'global#module',
      names: ['module'],
      bare: new Set(['children', 'exports', 'filename', 'id', 'isPreloading', 'loaded', 'parent', 'path', 'paths']),
    },
  ],
]);

/** The key of a heading that is about an object of a file or a member of one, and the key of that object. */
export function fileObject(page: string, parts: readonly string[]): { readonly key: string; readonly object: string } | undefined {
  const about = FILE_OBJECTS.get(page);
  if (about === undefined) return undefined;
  const { object, names, bare } = about;
  const written = parts.join('.');
  if (bare.has(written)) return { key: `${object}.${written}`, object };
  const name = names.find((known) => written === known || written.startsWith(`${known}.`));
  return name === undefined ? undefined : { key: `${object}${written.slice(name.length)}`, object };
}

/** Names before a dot under which the page of deprecations means a value, not the module of that name. */
const VALUES: ReadonlySet<string> = new Set(['buffer', 'module', 'zlib']);

/**
 * The key of a name that the page of deprecations heads an entry with, or undefined for one that names no module. A module
 * that code loads is its own key. Two spellings leave their module out: `Module` of `node:module`, and `SlowBuffer`.
 */
export function listedKey(name: string, isModule: (specifier: string) => boolean): string | undefined {
  if (name.startsWith('node:')) return name;
  if (name === 'SlowBuffer') return `node:buffer#${name}`;
  const [first = '', ...rest] = name.split('.');
  if (rest.length === 0) return undefined;
  if (first === 'Module') return `node:module#${rest.join('.')}`;
  return !VALUES.has(first) && isModule(first) ? partKey(`node:${first}#${rest.join('.')}`) : undefined;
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
