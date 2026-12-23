/**
 * Where a rule bundle is read from (D-24, T-05-34, T-05-36): a folder on disk, or texts that are already in memory. A
 * shared folder is outside every repository, and its file names, links and sizes are not trusted. A link below the
 * folder is never listed or followed, only regular files are read, and nothing here writes. A folder or file that is
 * swapped for a link between the check and the open is a race this narrows but cannot close.
 */
import fs from 'node:fs';
import path from 'node:path';
import { CONCEPT_MAX_BYTES } from './concepts.ts';

/** The most entries a folder listing looks at. */
export const BUNDLE_MAX_ENTRIES = 5000;
/** The most names a listed path has, its file name included. */
export const BUNDLE_MAX_LEVELS = 12;

/** Paths are below the reader's folder, with `/`, sorted by code unit. `truncated` says that some may be left out. */
export type BundleListing = { readonly paths: readonly string[]; readonly truncated: boolean } | { readonly missing: true };
export type BundleText = { readonly kind: 'ok'; readonly text: string } | { readonly kind: 'missing' | 'refused' };

export interface BundleReader {
  list(): Promise<BundleListing>;
  readText(path: string): Promise<BundleText>;
}

const MISSING: BundleText = { kind: 'missing' };
const REFUSED: BundleText = { kind: 'refused' };

const O_NOFOLLOW: number = (fs.constants as Partial<Record<string, number>>)['O_NOFOLLOW'] ?? 0;
// A file swapped for a pipe would otherwise hold the open until something writes to it.
const O_NONBLOCK: number = (fs.constants as Partial<Record<string, number>>)['O_NONBLOCK'] ?? 0;
// A byte order mark is kept: the concept reader allows for it.
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const isAbsent = (error: unknown): boolean => {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'ENOTDIR';
};

/** A path below the folder: relative, with no dot name and so no `.` or `..`, and no empty name. */
function isPlainPath(relPath: string): boolean {
  if (relPath.includes('\0') || path.win32.isAbsolute(relPath) || /^[A-Za-z]:/.test(relPath)) return false;
  return relPath.split('/').every((name) => name !== '' && !name.startsWith('.') && !name.split('\\').includes('..'));
}

/** The folder's own real path. The person names the folder, so a link in the way to it is followed. */
function realFolder(dir: string): string | undefined {
  try {
    return fs.realpathSync.native(dir);
  } catch {
    return undefined;
  }
}

/** At most `limit` entries of a folder, and whether it has more. */
async function entriesOf(dir: string, limit: number): Promise<{ entries: fs.Dirent[]; more: boolean }> {
  const entries: fs.Dirent[] = [];
  for await (const entry of await fs.promises.opendir(dir)) {
    if (entries.length === limit) return { entries, more: true };
    entries.push(entry);
  }
  return { entries, more: false };
}

async function listFolder(dir: string): Promise<BundleListing> {
  const root = realFolder(dir);
  if (root === undefined) return { missing: true };
  const paths: string[] = [];
  /** Folders still to open, each as its names below the root. Shallow ones come first. */
  const folders: string[][] = [[]];
  let seen = 0;
  let truncated = false;
  for (let at = 0; at < folders.length; at += 1) {
    const names = folders[at] as string[];
    let found: Awaited<ReturnType<typeof entriesOf>>;
    try {
      found = await entriesOf(path.join(root, ...names), BUNDLE_MAX_ENTRIES - seen);
    } catch (error) {
      if (!isAbsent(error)) truncated = true;
      else if (names.length === 0) return { missing: true };
      continue;
    }
    seen += found.entries.length;
    truncated ||= found.more;
    for (const entry of found.entries.sort((a, b) => byCodeUnit(a.name, b.name))) {
      // A link is neither a file nor a folder here.
      if (entry.name.startsWith('.') || !(entry.isFile() || entry.isDirectory())) continue;
      if (names.length === BUNDLE_MAX_LEVELS) truncated = true;
      else if (entry.isDirectory()) folders.push([...names, entry.name]);
      else paths.push([...names, entry.name].join('/'));
    }
  }
  return { paths: paths.sort(byCodeUnit), truncated };
}

async function readFolderText(dir: string, relPath: string): Promise<BundleText> {
  if (!isPlainPath(relPath)) return REFUSED;
  const root = realFolder(dir);
  if (root === undefined) return MISSING;
  const file = path.join(root, ...relPath.split('/'));
  let handle: fs.promises.FileHandle;
  try {
    if (!(await fs.promises.lstat(file)).isFile()) return REFUSED;
    // Any link on the way, inside the folder or out of it, gives another real path.
    if (fs.realpathSync.native(file) !== file) return REFUSED;
    handle = await fs.promises.open(file, fs.constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  } catch (error) {
    return isAbsent(error) ? MISSING : REFUSED;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > CONCEPT_MAX_BYTES) return REFUSED;
    // One byte of slack shows a file that grew since the stat.
    const buffer = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    return length > stat.size ? REFUSED : { kind: 'ok', text: decoder.decode(buffer.subarray(0, length)) };
  } catch {
    return REFUSED;
  } finally {
    await handle.close();
  }
}

export function createFolderReader(dir: string): BundleReader {
  return { list: () => listFolder(dir), readText: (relPath) => readFolderText(dir, relPath) };
}

/** A reader over the files of a commit, the staged content or a test, each under its `/` path. */
export function createTextsReader(texts: ReadonlyMap<string, string>): BundleReader {
  return {
    list: async () => ({ paths: [...texts.keys()].sort(byCodeUnit), truncated: false }),
    readText: async (relPath) => {
      const text = texts.get(relPath);
      if (text === undefined) return MISSING;
      return Buffer.byteLength(text, 'utf8') > CONCEPT_MAX_BYTES ? REFUSED : { kind: 'ok', text };
    },
  };
}
