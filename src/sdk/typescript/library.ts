/**
 * The library facts of the compiler a project installed (SDK-02, D-08; ADR 33, Proposed). Only the files the profile's
 * `lib` names, or that its target implies, are read, with the files they refer to. TypeScript 6 keeps them in the
 * `typescript` package and TypeScript 7 in a package for the platform.
 */
import { createHash } from 'node:crypto';
import { setImmediate as nextTurn } from 'node:timers/promises';

import type { SdkRecord, SdkSymbolRow } from '../../fact-store/index.ts';
import { declarationsIn, membersByType, rowsOf, withStatics } from './deprecated.ts';
import type { Declared, Placed } from './deprecated.ts';
import type { InstalledPackages } from './installed.ts';

export interface TypescriptLibInput {
  readonly installed: InstalledPackages;
  /** `compilerOptions.lib` of the confirmed profile, if it has one. */
  readonly lib: readonly string[] | null | undefined;
  readonly target: string | null | undefined;
  readonly platform: string;
  readonly arch: string;
}

export type TypescriptLib =
  | { readonly sdk: SdkRecord; readonly symbols: readonly SdkSymbolRow[]; readonly unread: number }
  | { readonly missing: 'typescript_facts_missing' };

const MAX_FILES = 256;
/** The file every layout has; a folder without it is a layout nobody knows. */
const MARKER = 'lib/lib.es5.d.ts';
const LIB_NAME = /^[a-z0-9]+(?:\.[a-z0-9]+)*$/i;
const YEAR_TARGET = /^es20(?:1[6-9]|2\d)$/;

interface Holder {
  readonly name: string;
  readonly dir: string;
  readonly version: string;
}

/** The package that holds the library files of the project's compiler. */
function holderOf({ installed, platform, arch }: TypescriptLibInput): Holder | null {
  const typescript = installed.find('typescript');
  if (typescript === null) return null;
  if (installed.readText(typescript.dir, MARKER) !== null) return { name: 'typescript', ...typescript };
  const name = `@typescript/typescript-${platform}-${arch}`;
  const native = installed.find(name, typescript.dir);
  if (native === null || native.version !== typescript.version || installed.readText(native.dir, MARKER) === null) return null;
  return { name, ...native };
}

/** The file TypeScript reads for a project that names no `lib`. */
function defaultFile(target: string | null | undefined, major: number): { readonly file: string; readonly unknown: number } {
  const fallback = major >= 6 ? 'lib.es2025.full.d.ts' : 'lib.d.ts';
  if (target === null || target === undefined) return { file: fallback, unknown: 0 };
  const name = target.toLowerCase();
  if (name === 'es3' || name === 'es5') return { file: 'lib.d.ts', unknown: 0 };
  if (name === 'es6' || name === 'es2015') return { file: 'lib.es6.d.ts', unknown: 0 };
  if (name === 'esnext' || YEAR_TARGET.test(name)) return { file: `lib.${name}.full.d.ts`, unknown: 0 };
  return { file: fallback, unknown: 1 };
}

/** The `lib` names for which TypeScript reads a file of another name. A test compares them with the compiler's own map. */
const LIB_ALIASES: ReadonlyMap<string, string> = new Map([
  ['es6', 'es2015'],
  ['es7', 'es2016'],
  ['esnext.asynciterable', 'es2018.asynciterable'],
  ['esnext.symbol', 'es2019.symbol'],
  ['esnext.bigint', 'es2020.bigint'],
  ['esnext.weakref', 'es2021.weakref'],
  ['esnext.object', 'es2024.object'],
  ['esnext.regexp', 'es2024.regexp'],
  ['esnext.string', 'es2024.string'],
  ['esnext.float16', 'es2025.float16'],
  ['esnext.iterator', 'es2025.iterator'],
  ['esnext.promise', 'es2025.promise'],
]);

/**
 * The file a `lib` name stands for. An older compiler may still have the file of an `esnext.` name itself; `lib.es6.d.ts`
 * is the default library of a target, which is not what the name `es6` reads.
 */
export function libraryFile(lib: string, has: (file: string) => boolean): string {
  const name = lib.toLowerCase();
  const own = `lib.${name}.d.ts`;
  const alias = LIB_ALIASES.get(name);
  return alias === undefined || (name !== 'es6' && has(own)) ? own : `lib.${alias}.d.ts`;
}

function rootsOf({ lib, target }: TypescriptLibInput, major: number, fileOf: (lib: string) => string): { readonly files: readonly string[]; readonly unknown: number } {
  if (lib === null || lib === undefined) {
    const { file, unknown } = defaultFile(target, major);
    return { files: [file], unknown };
  }
  const names = lib.filter((name) => LIB_NAME.test(name));
  return { files: [...new Set(names.map(fileOf))].sort(), unknown: lib.length - names.length };
}

export async function readTypescriptLib(input: TypescriptLibInput): Promise<TypescriptLib> {
  const holder = holderOf(input);
  if (holder === null) return { missing: 'typescript_facts_missing' };

  const fileOf = (lib: string): string => libraryFile(lib, (file) => input.installed.readText(holder.dir, `lib/${file}`) !== null);
  const { files: roots, unknown } = rootsOf(input, Number(holder.version.split('.', 1)[0]), fileOf);
  const source = `npm:${holder.name}@${holder.version}`;
  const hash = createHash('sha256');
  const items: Placed[] = [];
  const queue = [...roots];
  const seen = new Set(queue);
  let unread = unknown;
  let count = 0;

  for (let at = 0; at < queue.length; at += 1) {
    const file = queue[at]!;
    await nextTurn();
    const text = count < MAX_FILES ? input.installed.readText(holder.dir, `lib/${file}`) : null;
    if (text === null) {
      unread += 1;
      continue;
    }
    count += 1;
    let declared: readonly Declared[];
    try {
      declared = declarationsIn(text, file);
    } catch {
      unread += 1;
      continue;
    }
    hash.update(`${file}\0${text}\0`);
    for (const entry of declared) {
      if (entry.what === 'api') {
        // A library file is a global script: what it declares in a module of its own is no `lib#` name.
        if (entry.scope === null) items.push({ path: entry.path, api: entry, sourceUrl: `${source}/lib/${file}` });
      } else if (entry.what === 'reference' && entry.lib !== null && LIB_NAME.test(entry.lib) && !seen.has(fileOf(entry.lib))) {
        seen.add(fileOf(entry.lib));
        queue.push(fileOf(entry.lib));
      }
    }
  }

  // Projects with the same compiler and other libraries have other facts, so the chosen files are part of the id.
  const variant = `lib-${createHash('sha256').update(roots.join('\n')).digest('hex').slice(0, 8)}`;
  return {
    sdk: {
      id: `typescript:${holder.version}~${variant}`,
      platform: 'typescript',
      version: holder.version,
      build: null,
      variant,
      sourceUrl: source,
      readAt: new Date().toISOString(),
      etag: null,
      contentSha256: hash.digest('hex'),
    },
    symbols: rowsOf([{ prefix: 'lib', items: withStatics(items, [membersByType(items)]) }]),
    unread,
  };
}
