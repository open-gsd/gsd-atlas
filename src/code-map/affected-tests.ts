/**
 * The tests that a change may break (D-14): the test files that the walk reaches, and the test files whose text names the
 * file of a target. A test can start a program by its path, or read a file, without an import, and no walk sees that. The
 * list can still miss a test, and the answer says so.
 *
 * Imports are the walk's part. The text is searched for a name that one file of the index has, because a common one, such
 * as `index`, stands in most tests and says nothing about them.
 */
import path from 'node:path';
import type { FileUse, Target, TestFile, TextHits } from './types.ts';

const TEST_NAME = /\.(?:test|spec)\.[^.]+$/;
const TEST_FOLDERS: ReadonlySet<string> = new Set(['test', 'tests', '__tests__']);

/** Told from the path alone: a name `x.test.*` or `x.spec.*`, or a folder `test`, `tests` or `__tests__` above it. */
export function isTestPath(file: string): boolean {
  const folders = file.split('/');
  const name = folders.pop() ?? '';
  return TEST_NAME.test(name) || folders.some((folder) => TEST_FOLDERS.has(folder));
}

/**
 * The text search of the test files of the index, over a snapshot taken for this question. `wordsFor` gets every file of
 * that snapshot and gives the words to search for.
 */
export type TestSearch = (wordsFor: (files: readonly string[]) => readonly string[]) => Promise<TextHits>;

export interface AffectedTests {
  /** Those of the walk, in its order, and then those that only name a target, by path. */
  readonly items: readonly TestFile[];
  /** True when a test file may hold a name and was not looked at. */
  readonly unsearched: boolean;
  /** True when the search stopped at a cap or at the time of the question. */
  readonly cut: boolean;
}

const withoutEnding = (file: string): string => file.slice(0, file.length - path.posix.extname(file).length);

/**
 * What a test writes when it names `file`: its name without the ending, with as many of its folders as it takes until no
 * other file of `files` ends in the same way, and at most its whole path. A file in the root has no folder to add, so
 * where others have its name it keeps its ending. Every file of the index counts, test files too.
 */
function nameAmong(file: string, files: readonly string[]): string {
  const others = files.filter((other) => other !== file).map((other) => `/${withoutEnding(other)}`);
  const parts = withoutEnding(file).split('/');
  for (let count = 1; count <= parts.length; count += 1) {
    const name = parts.slice(-count).join('/');
    if (!others.some((other) => other.endsWith(`/${name}`))) return name;
  }
  return parts.length === 1 ? file : parts.join('/');
}

/**
 * `walk` holds the test files that the walk reached, in their order. The names of the targets' files are searched for;
 * a target that is a test itself is not, since no test is expected to name another one.
 */
export async function affectedTests(walk: readonly FileUse[], search: TestSearch | undefined, targets: readonly Target[]): Promise<AffectedTests> {
  const named = targets.filter((target) => !isTestPath(target.path));
  if (named.length === 0) return { items: walk, unsearched: false, cut: false };
  if (search === undefined) return { items: walk, unsearched: true, cut: false };

  const names = new Map<string, string>();
  const found = await search((files) => {
    for (const target of named) names.set(target.path, nameAmong(target.path, files));
    return [...new Set(names.values())];
  });
  const known = new Set([...walk.map((file) => file.path), ...targets.map((target) => target.path)]);
  const inText = new Map<string, { readonly words: Set<string>; readonly lines: Set<number> }>();
  for (const hit of found.hits) {
    if (known.has(hit.path)) continue;
    const file = inText.get(hit.path) ?? { words: new Set<string>(), lines: new Set<number>() };
    inText.set(hit.path, file);
    file.words.add(hit.word);
    for (const line of hit.lines) file.lines.add(line);
  }
  const rest: TestFile[] = [...inText].map(([file, hit]) => ({
    path: file,
    uses: 0,
    of: named.filter((target) => hit.words.has(names.get(target.path) ?? '')),
    places: [],
    namedInText: true,
    lines: [...hit.lines].sort((a, b) => a - b),
  }));
  return { items: [...walk, ...rest], unsearched: found.cut || found.changed.length > 0, cut: found.cut };
}
