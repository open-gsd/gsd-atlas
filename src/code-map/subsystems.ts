/**
 * The subsystems that a change reaches (D-14). A file belongs to the nearest folder above it, below the root, that holds
 * a `package.json`. A file of no such folder belongs to the first two folders of its path, and a file in the root to
 * `.`. The rule that named a subsystem stands in `by`.
 */
import type { AffectedFile, Subsystem } from './types.ts';

/** The folders above a file, nearest first; the root is none of them. */
function above(file: string): string[] {
  const parts = file.split('/').slice(0, -1);
  return parts.map((_, index) => parts.slice(0, parts.length - index).join('/'));
}

/** Every folder that can be the package of one of the files. */
export const foldersAbove = (files: readonly AffectedFile[]): string[] => [...new Set(files.flatMap((file) => above(file.path)))];

function subsystemOf(file: string, packages: ReadonlySet<string>): Pick<Subsystem, 'path' | 'by'> {
  const owner = above(file).find((folder) => packages.has(folder));
  if (owner !== undefined) return { path: owner, by: 'package' };
  const folder = file.split('/').slice(0, -1).slice(0, 2).join('/');
  return { path: folder === '' ? '.' : folder, by: 'path' };
}

const nearest = (hop: number | undefined): number => hop ?? Number.MAX_SAFE_INTEGER;

/** By the smallest hop, then the number of files, then the folder. `packages` are the folders that hold a `package.json`. */
export function subsystemsOf(files: readonly AffectedFile[], packages: ReadonlySet<string>): Subsystem[] {
  const found = new Map<string, Subsystem>();
  for (const file of files) {
    const { path, by } = subsystemOf(file.path, packages);
    const known = found.get(path);
    const hop = Math.min(nearest(known?.hop), nearest(file.hop));
    found.set(path, { path, files: (known?.files ?? 0) + 1, ...(hop === Number.MAX_SAFE_INTEGER ? {} : { hop }), by });
  }
  return [...found.values()].sort((a, b) => nearest(a.hop) - nearest(b.hop) || b.files - a.files || (a.path < b.path ? -1 : 1));
}
