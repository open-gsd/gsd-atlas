/**
 * Node.js, as the built-in families read it (`sdk.ts`; D-60): how its keys, levels and versions are written, which of its
 * globals browsers have too, and how a missing API is kept behind a test. What the families decide is in `policy.ts`.
 */
import { compare } from 'semver';

import { availabilityOver } from '../node-range.ts';
import { guardedRange } from '../uses/node-runtime.ts';
import type { ApiUse } from '../uses/analyse.ts';
import type { Level, Sdk } from './sdk.ts';
import { fill, WORDING } from './wording.ts';

/** Node's stability index, without the sub-level. */
const LEVELS: readonly Level[] = ['deprecated', 'experimental', 'stable', 'legacy'];

/** The module of a `node:` key. A global has no module. */
const moduleOf = (key: string): string | null => (key.startsWith('node:') ? key.replace(/#.*$/s, '') : null);

/** A member is written after `#`, and a member of a member after `.`. */
function holdersOf(key: string): readonly string[] {
  const hash = key.indexOf('#');
  const holders: string[] = [];
  for (let at = key.lastIndexOf('.'); hash !== -1 && at > hash; at = key.lastIndexOf('.', at - 1)) holders.push(key.slice(0, at));
  return holders;
}

/** The globals that Node alone has. Every other global may be a browser's too. */
const OWN_GLOBALS: ReadonlySet<string> = new Set([
  'Buffer',
  '__dirname',
  '__filename',
  'clearImmediate',
  'exports',
  'global',
  'module',
  'process',
  'require',
  'setImmediate',
]);

/**
 * The globals of Node's own that a file may replace by giving the name a value, as with a `Buffer` of a package. The
 * loader, `process` and the module's own objects are not among them.
 */
const REPLACEABLE: ReadonlySet<string> = new Set([...OWN_GLOBALS].filter((name) => !['exports', 'module', 'process', 'require'].includes(name)));

/** The members of `import.meta` that no browser has, so they are judged in every file (D-56). */
const OWN_META: ReadonlySet<string> = new Set(['main', 'dirname', 'filename']);

/** The name of the global that a key is of. */
const globalOf = (key: string): string | undefined => /^global#([^.#]*)/.exec(key)?.[1];

function shared(key: string): boolean {
  const meta = /^global#import\.meta\.([^.#]*)/.exec(key)?.[1];
  if (meta !== undefined) return !OWN_META.has(meta);
  const name = globalOf(key);
  return name !== undefined && !OWN_GLOBALS.has(name);
}

/**
 * From what makes an instance out of content to what makes one of a size, where a constructor did both. Node's note on
 * such a constructor is a list, which the reader of notes does not read, so the pair is Atlas's own.
 */
const BY_SIZE: ReadonlyMap<string, string> = new Map([['global#Buffer.from', 'global#Buffer.alloc']]);

const MEMBER = /^[A-Za-z_$][\w$]*$/;

/**
 * Where the module itself is not there, the way is to load it behind a version test, however the use was written. Else a
 * static import fails before any test runs, so its approved way is another kind of import.
 */
function keepWay({ key, static_import }: ApiUse, moduleLacked: boolean): { readonly text: string; readonly example?: string } {
  if (moduleLacked) return { text: WORDING.loadThenTest };
  if (!static_import) return { text: WORDING.availability };
  const hash = key.indexOf('#');
  if (hash === -1) return { text: WORDING.loadThenTest };
  const member = key.slice(hash + 1);
  const example = fill(WORDING.importThenTestExample, { module: key.slice(0, hash), member });
  return { text: WORDING.importThenTest, ...(MEMBER.test(member) ? { example } : {}) };
}

export const NODE: Sdk = {
  platform: 'node',
  nouns: { sdk: 'Node', target: '`engines`' },
  targetOf: ({ engines }) => engines,
  noTarget: 'engines_range_missing',
  levelOf: ({ stability }) => (stability === null ? null : (LEVELS[Math.floor(Number(stability))] ?? null)),
  moduleOf,
  holdersOf,
  over: ({ added, removed }, engines) => availabilityOver({ added, removed, engines }),
  narrowed: guardedRange,
  compare: (a, b) => compare(a, b),
  shared,
  // `import.meta` is no global of a browser, so it has words of its own.
  sharedWords: (key) => (key.startsWith('global#import.meta.') ? WORDING.sharedMeta : WORDING.sharedGlobal),
  replaceable: (key) => {
    const name = globalOf(key);
    return name !== undefined && REPLACEABLE.has(name);
  },
  pairOf: (key, replacement) => (key.endsWith('.new') ? BY_SIZE.get(replacement) : undefined),
  keepWay,
};
