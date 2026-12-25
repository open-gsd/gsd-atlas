/**
 * The packages a project has installed, read as data (SDK-02; ADR 33, Proposed). An installed package is untrusted:
 * only its `package.json` and `.d.ts` files are read, none of them from outside its real folder, and nothing in it is run.
 */
import fs from 'node:fs';
import path from 'node:path';

export interface InstalledPackage {
  /** The package's real folder, with every link followed. */
  readonly dir: string;
  readonly version: string;
}

export interface InstalledPackages {
  /** The package of that name in the project's `node_modules`, or, with `from`, as a package in that folder would find it. */
  find(name: string, from?: string): InstalledPackage | null;
  /** The package names under one folder of `node_modules`, such as `@types`, sorted. */
  list(dir: string): readonly string[];
  /** The text of a `package.json` or `.d.ts` file below `dir`, or null. */
  readText(dir: string, file: string): string | null;
}

const MAX_FILE_BYTES = 8 * 1024 * 1024;

const PACKAGE_NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~_-][a-z0-9._~-]*$/i;
const SCOPE_NAME = /^@[a-z0-9~-][a-z0-9._~-]*$/i;
/** A plain semantic version. It ends up in an SDK id, so nothing else is taken. */
const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[0-9A-Za-z.-]{1,64})?(?:\+[0-9A-Za-z.-]{1,64})?$/;

const readable = (file: string): boolean => path.basename(file) === 'package.json' || file.endsWith('.d.ts');

function readText(dir: string, file: string): string | null {
  if (!readable(file)) return null;
  try {
    const root = fs.realpathSync(dir);
    const real = fs.realpathSync(path.resolve(root, file));
    if (!real.startsWith(root + path.sep) || !readable(real)) return null;
    const stat = fs.statSync(real);
    return stat.isFile() && stat.size <= MAX_FILE_BYTES ? fs.readFileSync(real, 'utf8') : null;
  } catch {
    return null;
  }
}

function versionOf(dir: string): string | null {
  const text = readText(dir, 'package.json');
  if (text === null) return null;
  try {
    const parsed: unknown = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
    const version = typeof parsed === 'object' && parsed !== null ? (parsed as { version?: unknown }).version : undefined;
    return typeof version === 'string' && VERSION.test(version) ? version : null;
  } catch {
    return null;
  }
}

/** The `node_modules` folders Node would search from a folder, nearest first. */
function lookupDirs(from: string): readonly string[] {
  const out: string[] = [];
  for (let dir = from; ; dir = path.dirname(dir)) {
    out.push(path.basename(dir) === 'node_modules' ? dir : path.join(dir, 'node_modules'));
    if (path.dirname(dir) === dir) return out;
  }
}

export function createInstalledPackages(projectRoot: string): InstalledPackages {
  const top = path.join(path.resolve(projectRoot), 'node_modules');
  return {
    find(name, from) {
      if (!PACKAGE_NAME.test(name)) return null;
      for (const base of from === undefined ? [top] : lookupDirs(from)) {
        let dir: string;
        try {
          dir = fs.realpathSync(path.join(base, name));
        } catch {
          continue;
        }
        const version = versionOf(dir);
        return version === null ? null : { dir, version };
      }
      return null;
    },

    list(dir) {
      // Only a scope folder such as `@types` is listed.
      if (!SCOPE_NAME.test(dir)) return [];
      try {
        return fs
          .readdirSync(path.join(top, dir), { withFileTypes: true })
          .filter((entry) => (entry.isDirectory() || entry.isSymbolicLink()) && PACKAGE_NAME.test(entry.name))
          .map((entry) => entry.name)
          .sort();
      } catch {
        return [];
      }
    },

    readText,
  };
}
