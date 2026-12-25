/**
 * The facts of the installed `@types` packages (SDK-02, D-08; ADR 33, Proposed). Each package is read from its main
 * declaration file and the files of its own that it refers to or re-exports. Node's type package is keyed as Node's own
 * data is, so that Node's data can be preferred by key.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';

import type { SdkRecord, SdkSymbolRow } from '../../fact-store/index.ts';
import { declarationsIn, membersByType, rowsOf, withStatics } from './deprecated.ts';
import type { AssignDeclared, Declared, ExportDeclared, ImportDeclared, Placed, Scope } from './deprecated.ts';
import type { InstalledPackage, InstalledPackages } from './installed.ts';

export interface TypesFacts {
  readonly sdk: SdkRecord;
  readonly symbols: readonly SdkSymbolRow[];
  /** Files that are not there, lead out of the package, do not parse or are over the file count. */
  readonly unread: number;
}

const MAX_PACKAGES = 200;
const MAX_FILES = 256;
/** Declarations looked at while following one package's exports; Node's type package needs a small part of it. */
const MAX_WORK = 5_000_000;
const GLOBAL = 'global';
const FILE = 'file:';
const MODULE = 'module:';
/** A `declare module` name that an import can write: no pattern and no relative path. */
const MODULE_NAME = /^(?:node:)?(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~_-][a-z0-9._~-]*(?:\/[a-z0-9._~-]+)*$/i;

/** One file of a package: what it declares, and the file each of its relative specifiers leads to. */
interface PackageFile {
  readonly declared: readonly Declared[];
  readonly relative: ReadonlyMap<string, string>;
}

interface PackageRead {
  readonly files: ReadonlyMap<string, PackageFile>;
  readonly main: string | null;
  readonly unread: number;
  readonly sha256: string;
}

type Link = { readonly file: string } & ({ readonly entry: AssignDeclared } | { readonly entry: ExportDeclared } | { readonly entry: ImportDeclared });

const inside = (file: string): boolean => file !== '..' && !file.startsWith('../') && !path.posix.isAbsolute(file);

/** The declaration file a relative specifier in `from` names, or null when the package has none inside itself. */
function resolveFile(has: (file: string) => boolean, from: string, specifier: string): string | null {
  const target = path.posix.join(path.posix.dirname(from), specifier);
  if (!inside(target)) return null;
  const stem = target.replace(/\.(?:[cm]?js|ts)$/, '');
  const tries = target.endsWith('.d.ts') ? [target] : [`${stem}.d.ts`, path.posix.join(stem, 'index.d.ts')];
  return tries.find(has) ?? null;
}

/** Whether the package has a file. Each is asked for once, however many spellings name it (T-05-29). */
function lookup(installed: InstalledPackages, dir: string): (file: string) => boolean {
  const known = new Map<string, boolean>();
  return (file) => {
    let found = known.get(file);
    if (found === undefined) known.set(file, (found = installed.readText(dir, file) !== null));
    return found;
  };
}

/** `types` or `typings` of the package file, else `index.d.ts`. */
function mainOf(installed: InstalledPackages, dir: string, has: (file: string) => boolean): string | null {
  let named: unknown;
  try {
    const manifest = JSON.parse((installed.readText(dir, 'package.json') ?? '{}').replace(/^\uFEFF/, '')) as { types?: unknown; typings?: unknown };
    named = manifest.types ?? manifest.typings;
  } catch {
    named = undefined;
  }
  if (typeof named === 'string' && named !== '') return resolveFile(has, 'package.json', named);
  return has('index.d.ts') ? 'index.d.ts' : null;
}

async function readPackage(installed: InstalledPackages, { dir }: InstalledPackage): Promise<PackageRead> {
  const files = new Map<string, PackageFile>();
  const has = lookup(installed, dir);
  const main = mainOf(installed, dir, has);
  const hash = createHash('sha256');
  const queue = main === null ? [] : [main];
  const seen = new Set(queue);
  let unread = main === null ? 1 : 0;
  const follow = (file: string): void => {
    if (!seen.has(file)) {
      seen.add(file);
      queue.push(file);
    }
  };

  for (let at = 0; at < queue.length; at += 1) {
    const file = queue[at]!;
    await nextTurn();
    const text = at < MAX_FILES ? installed.readText(dir, file) : null;
    if (text === null) {
      unread += 1;
      continue;
    }
    let declared: readonly Declared[];
    try {
      declared = declarationsIn(text, file);
    } catch {
      unread += 1;
      continue;
    }
    hash.update(`${file}\0${text}\0`);
    const relative = new Map<string, string>();
    for (const entry of declared) {
      if (entry.what === 'reference') {
        if (entry.path === null) continue;
        const target = path.posix.join(path.posix.dirname(file), entry.path);
        if (inside(target) && target.endsWith('.d.ts')) follow(target);
        else unread += 1;
      } else if ((entry.what === 'export' || entry.what === 'import') && entry.from?.startsWith('.') === true && !relative.has(entry.from)) {
        const target = resolveFile(has, file, entry.from);
        if (target === null) unread += 1;
        else {
          relative.set(entry.from, target);
          follow(target);
        }
      }
    }
    files.set(file, { declared, relative });
  }
  return { files, main, unread, sha256: hash.digest('hex') };
}

/** The items below `base`, named from there. */
const below = (items: readonly Placed[], base: readonly string[]): Placed[] =>
  items.filter((item) => base.every((part, index) => item.path[index] === part)).map((item) => ({ ...item, path: item.path.slice(base.length) }));

const prefixed = (items: readonly Placed[], name: string): Placed[] => items.map((item) => ({ ...item, path: [name, ...item.path] }));

/** What each scope of the package holds, and what each module among them hands out. */
function scopesOf({ files }: PackageRead, sourceUrl: string) {
  const items = new Map<string, Placed[]>();
  const links = new Map<string, Link[]>();
  const keyOfScope = (scope: string | null, file: string): string => (scope === null ? GLOBAL : scope === '' ? FILE + file : MODULE + scope);
  const into = <T>(map: Map<string, T[]>, key: string, value: T): void => {
    const list = map.get(key);
    if (list === undefined) map.set(key, [value]);
    else list.push(value);
  };
  for (const [file, { declared }] of files) {
    for (const entry of declared) {
      if (entry.what === 'reference') continue;
      const key = keyOfScope(entry.scope, file);
      if (entry.what === 'api') into(items, key, { path: entry.path, api: entry, sourceUrl: `${sourceUrl}/${file}` });
      else into(links, key, { file, entry } as Link);
    }
  }

  const globalMembers = membersByType(items.get(GLOBAL) ?? []);
  for (const [key, list] of items) items.set(key, withStatics(list, [membersByType(list), globalMembers]));

  const done = new Map<string, readonly Placed[]>();
  const open = new Set<string>();
  let spent = 0;
  /** Exports of exports can multiply without end, so the walk over them has a budget. */
  const spend = (count: number): void => {
    spent += count;
    if (spent > MAX_WORK) throw new Error('too many exports');
  };
  const find = (list: readonly Placed[], base: readonly string[]): Placed[] => {
    spend(list.length);
    return below(list, base);
  };

  const resolve = (from: string, file: string): string | null => {
    const target = files.get(file)?.relative.get(from);
    if (target !== undefined) return FILE + target;
    return items.has(MODULE + from) || links.has(MODULE + from) ? MODULE + from : null;
  };
  const exportsFrom = (from: string, file: string): readonly Placed[] => {
    const key = resolve(from, file);
    return key === null ? [] : exportsOf(key);
  };

  /** What a name of this scope stands for: an import, a declaration of the scope, or a global one. */
  const under = (key: string, target: readonly string[]): readonly Placed[] => {
    const [head, ...rest] = target;
    const imported = links.get(key)?.find((link) => link.entry.what === 'import' && link.entry.local === head);
    if (imported !== undefined && imported.entry.what === 'import') {
      const { from, name } = imported.entry;
      return find(exportsFrom(from, imported.file), name === null ? rest : [name, ...rest]);
    }
    const own = find(items.get(key) ?? [], target);
    return own.length > 0 ? own : find(items.get(GLOBAL) ?? [], target);
  };

  const exportsOf = (key: string): readonly Placed[] => {
    const known = done.get(key);
    if (known !== undefined) return known;
    // Modules that export each other add nothing the second time round.
    if (open.has(key)) return [];
    open.add(key);
    const own = items.get(key) ?? [];
    const linked = links.get(key) ?? [];
    const assigned = linked.find((link) => link.entry.what === 'assign');
    let out: Placed[];
    if (assigned !== undefined && assigned.entry.what === 'assign') {
      out = [...own.filter((item) => item.path.length === 0), ...under(key, assigned.entry.target)];
    } else {
      out = [...own];
      for (const { entry, file } of linked) {
        if (entry.what !== 'export') continue;
        const { from, names, namespace } = entry;
        if (names === null) {
          if (from === null) continue;
          const source = exportsFrom(from, file);
          spend(source.length);
          const added = namespace === null ? source.filter((item) => item.path.length > 0 && item.path[0] !== 'default') : prefixed(source, namespace);
          for (const item of added) out.push(item);
        } else {
          for (const { local, exported } of names) {
            const source = from === null ? under(key, local.split('.')) : find(exportsFrom(from, file), [local]);
            spend(source.length);
            for (const item of prefixed(source, exported)) out.push(item);
          }
        }
      }
    }
    open.delete(key);
    done.set(key, out);
    return out;
  };

  return { items, links, exportsOf };
}

/** The rows of one package: its own module, the modules it declares and its globals. */
function symbolsOf(read: PackageRead, name: string, sourceUrl: string): SdkSymbolRow[] {
  const isNode = name === 'node';
  const specifier = name.includes('__') ? `@${name.replace('__', '/')}` : name;
  const { items, links, exportsOf } = scopesOf(read, sourceUrl);
  const scopes: Scope[] = [{ prefix: GLOBAL, items: (items.get(GLOBAL) ?? []).filter((item) => item.path.length > 0) }];

  const main = read.main === null ? null : FILE + read.main;
  if (main !== null && (items.has(main) || links.has(main))) {
    const header: Placed = {
      path: [],
      api: { what: 'api', scope: '', path: [], kind: 'module', declaration: null, deprecated: null, typeName: null },
      sourceUrl: `${sourceUrl}/${read.main}`,
    };
    scopes.push({ prefix: specifier, items: [header, ...exportsOf(main)] });
  }
  for (const key of new Set([...items.keys(), ...links.keys()])) {
    const module = key.startsWith(MODULE) ? key.slice(MODULE.length) : null;
    if (module === null || !MODULE_NAME.test(module)) continue;
    // Node's types declare each module with and without `node:`; Node's data knows it with it.
    scopes.push({ prefix: isNode ? `node:${module.replace(/^node:/, '')}` : module, items: exportsOf(key) });
  }
  return rowsOf(scopes);
}

/** The first 200 installed `@types` packages by name. A package without a version has no SDK and is left out. */
export async function readTypesPackages({ installed }: { readonly installed: InstalledPackages }): Promise<readonly TypesFacts[]> {
  const out: TypesFacts[] = [];
  for (const name of [...installed.list('@types')].sort().slice(0, MAX_PACKAGES)) {
    const found = installed.find(`@types/${name}`);
    if (found === null) continue;
    const sourceUrl = `npm:@types/${name}@${found.version}`;
    const read = await readPackage(installed, found);
    let symbols: SdkSymbolRow[] = [];
    let { unread } = read;
    try {
      symbols = symbolsOf(read, name, sourceUrl);
    } catch {
      // A package built to overflow the walk over its exports costs its own facts only.
      unread += 1;
    }
    out.push({
      sdk: {
        id: `types/${name}:${found.version}`,
        platform: `types/${name}`,
        version: found.version,
        build: null,
        variant: null,
        sourceUrl,
        readAt: new Date().toISOString(),
        etag: null,
        contentSha256: read.sha256,
      },
      symbols,
      unread,
    });
  }
  return out;
}
