/**
 * What a list of users may miss (D-15, MAP-19). The list comes from the index, which does not follow every way of taking
 * a name. So a whole-word text search for the name runs over the indexed files, and what it finds beside the list is named
 * as places to examine. A text match is never a user.
 *
 * A file that loads a module from a computed path can use a target without holding a name of it. Where the path is certain
 * to end in a name, the load counts only when that name could load a file of the targets, and the file is named. A load
 * with no such end could take anything: its file is counted and not named, unless it holds a name.
 *
 * The files are text of a repository, which is not trusted: names are compared as they are, no pattern is built from one,
 * and the result holds paths and numbers of lines, never a text of a file.
 */
import { posix } from 'node:path';
import { resolveSpecifier } from '../fact-store/index.ts';
import type { ComputedLoad, Watermark } from '../facts/index.ts';
import { breathe } from '../query/index.ts';
import { codeOf } from './comments.ts';
import type { CheckPlace, Completeness, IncompleteReason, MapSnapshot, SearchOptions, SourceUses, TextHits } from './types.ts';

/** The most files and bytes that one search reads, the most files that are named and the most names of one file. */
export const COMPLETE_LIMITS = { files: 10_000, bytes: 64 * 1024 * 1024, check: 20, names: 10 } as const;

/** A name of fewer letters stands in too many places to say anything. */
const SHORTEST_NAME = 3;
/** The name of a default export that has no name of its own. Each `switch` holds the word. */
const UNNAMED = 'default';
/** The files whose comments and strings `codeOf` can tell. JSX holds text that looks like code, so it is not here. */
const PLAIN_SOURCE = /\.[cm]?[jt]s$/;
const NAME_CHARACTER = /[$\u200c\u200d\p{ID_Continue}]/u;

/** The reasons in the order in which an answer gives them. */
const REASONS: readonly IncompleteReason[] = [
  'name_found_in_text',
  'computed_path',
  'name_too_short',
  'names_not_searched',
  'more_names',
  'list_capped',
  'search_cut',
  'files_changed',
  'snapshot_moved',
];

export interface Listed {
  /** The files that the list holds. */
  readonly files: readonly string[];
  /** The files of the targets. */
  readonly own: readonly string[];
  /** That of the list, where it is a list of the index. */
  readonly watermark?: Watermark | undefined;
  /** True when the list was cut. */
  readonly capped?: boolean | undefined;
  /** True when the targets have more names than are searched. */
  readonly moreNames?: boolean | undefined;
  /** True when not all names of the targets are known. */
  readonly unknownNames?: boolean | undefined;
  /** The files that the answer already tells as found by a text search, so they get no second mark. */
  readonly told?: readonly string[] | undefined;
}

export interface CompletenessDeps {
  /** Taken before the list was asked for. */
  readonly snapshot: MapSnapshot;
  readonly searchText: (words: readonly string[], options: SearchOptions) => Promise<TextHits>;
  /** The imports and reference sites of one indexed file; null where the index has none. */
  readonly sourceOf: (path: string) => Promise<SourceUses | null>;
  /** True when the file at `path` defines `name`. */
  readonly defines: (path: string, name: string) => Promise<boolean>;
  /**
   * For each file that loads a module from a computed path, those loads, in one read. Without it, or where it gives
   * nothing, `sourceOf` is asked for each file.
   */
  readonly computed?: (() => Promise<ReadonlyMap<string, readonly ComputedLoad[]> | undefined>) | undefined;
  /**
   * The source files that the worktree has now and that the snapshot does not hold. They are told as changed files.
   * Where it fails, or does not end in the time of the question, the list is not known to be complete.
   */
  readonly notIndexed?: (() => Promise<readonly string[]>) | undefined;
  /** The name of the folder of the repository, which a path can end in to load the repository itself. */
  readonly root?: string | undefined;
  /** The text of a file. Without it, no file is taken away and no file gets the mark `inTextOnly`. */
  readonly readText?: ((path: string) => Promise<string | null>) | undefined;
  readonly signal?: AbortSignal | undefined;
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** How often `line` holds `name` with no letter of a name on either side, as the search tells words. */
function occurrences(line: string, name: string): number {
  const goesOn = (char: string | undefined): boolean => char !== undefined && NAME_CHARACTER.test(char);
  let found = 0;
  for (let at = line.indexOf(name); at !== -1; at = line.indexOf(name, at + 1)) {
    const before = [...line.slice(Math.max(0, at - 2), at)].at(-1);
    const after = line.codePointAt(at + name.length);
    if (!goesOn(before) && !goesOn(after === undefined ? undefined : String.fromCodePoint(after))) found += 1;
  }
  return found;
}

/**
 * True when each place of `file` that holds `name` takes it from another file that defines it, by a path that is known:
 * the statement that imports it, or a site of the index that uses what was imported. A line that holds the name more often
 * than the index accounts for keeps the file, as `[LIMIT, registry.limits.LIMIT]` must.
 */
async function takesAnother(
  deps: CompletenessDeps,
  own: ReadonlySet<string>,
  file: string,
  name: string,
  lines: readonly number[],
): Promise<boolean> {
  if (deps.readText === undefined) return false;
  const source = await deps.sourceOf(file);
  if (source === null) return false;
  const paths = new Set(deps.snapshot.files.keys());
  const isAnother = async (specifier: string): Promise<boolean> => {
    const [target, ...more] = resolveSpecifier(file, specifier, paths);
    return target !== undefined && more.length === 0 && !own.has(target) && (await deps.defines(target, name));
  };

  /** For each line, the number of places on it that are of the other definition. */
  const accounted = new Map<number, number>();
  const account = (line: number): void => void accounted.set(line, (accounted.get(line) ?? 0) + 1);
  /** The names that this file has for the other definition. */
  const locals = new Set<string>();
  let takes = false;
  for (const site of source.imports) {
    if (site.computed === true) return false;
    const named = (site.bindings ?? []).filter((binding) => binding.imported === name);
    const whole = (site.bindings ?? []).some((binding) => binding.imported === '*');
    if (named.length === 0 && !whole) continue;
    if (!(await isAnother(site.path))) {
      // A module that is not the other one is of no account; the name taken from it is.
      if (named.length > 0) return false;
      continue;
    }
    takes = true;
    for (const binding of named) locals.add(binding.local);
    if (named.length > 0) for (let line = site.span.startLine; line <= site.span.endLine; line += 1) account(line + 1);
  }
  if (!takes) return false;
  for (const site of source.refSites) {
    if (site.name !== name) continue;
    const other = site.kind === 'member' ? site.importPath !== undefined && (await isAnother(site.importPath)) : locals.has(name);
    if (other) account(site.span.startLine + 1);
  }

  const text = (await deps.readText(file))?.normalize('NFC').split('\n');
  return text !== undefined && lines.every((line) => occurrences(text[line - 1] ?? '', name) <= (accounted.get(line) ?? 0));
}

/** True when none of the names stands in the code of the file. False where that can not be told. */
async function inTextOnly(deps: CompletenessDeps, file: string, names: readonly string[]): Promise<boolean> {
  if (deps.readText === undefined || deps.signal?.aborted === true || !PLAIN_SOURCE.test(file)) return false;
  const text = await deps.readText(file);
  const code = text === null ? null : codeOf(text)?.normalize('NFC');
  return code !== null && code !== undefined && names.every((name) => !code.includes(name));
}

/** A path as a file system that does not tell upper case from lower case, or one form of a letter from another, has it. */
const folded = (value: string): string => value.normalize('NFC').toLowerCase();

/** True when `main` of a package in `folder` names one of `targets`, or names something that can not be told. */
function mainNames(text: string, folder: string, targets: ReadonlySet<string>): boolean {
  let main: unknown;
  try {
    main = (JSON.parse(text) as { main?: unknown } | null)?.main;
  } catch {
    return false;
  }
  if (typeof main !== 'string' || main === '') return false;
  if (posix.isAbsolute(main)) return true;
  const specifier = /^\.\.?(?:\/|$)/.test(main) ? main : `./${main}`;
  return resolveSpecifier(posix.join(folder, '_'), folded(specifier), targets).length > 0;
}

/**
 * Whether a path that ends in `name` could load a file of `own`. A target that is wrongly left out is a user that nobody
 * examines, so only the last name is compared, and no folder before it:
 *
 * - the file itself, or the file without its extension, or the source of a `.js` path (the rule of `resolveSpecifier`);
 * - the folder of an index file;
 * - a folder with a `package.json`: what its `main` names, and each file of the folder, which `main` may be built from.
 */
function couldLoad(deps: CompletenessDeps, own: ReadonlySet<string>): (name: string) => Promise<boolean> {
  const targets = new Set([...own].map(folded));
  /** Each folder of the snapshot, by its name in lower case. */
  let folders: Map<string, string[]> | undefined;
  const foldersNamed = (name: string): readonly string[] => {
    if (folders === undefined) {
      folders = new Map();
      const all = new Set<string>();
      for (const file of deps.snapshot.files.keys()) {
        for (let dir = posix.dirname(file); dir !== '.' && !all.has(dir); dir = posix.dirname(dir)) all.add(dir);
      }
      for (const dir of all) {
        const last = folded(posix.basename(dir));
        folders.set(last, [...(folders.get(last) ?? []), dir]);
      }
    }
    const root = deps.root !== undefined && folded(deps.root) === name ? [''] : [];
    return [...root, ...(folders.get(name) ?? [])];
  };

  const loadsFolder = async (folder: string): Promise<boolean> => {
    if (resolveSpecifier(posix.join(folder, '_'), '.', targets).length > 0) return true;
    const inside = folder === '' || [...targets].some((target) => target.startsWith(`${folded(folder)}/`));
    if (deps.readText === undefined) return inside;
    const text = await deps.readText(posix.join(folder, 'package.json'));
    return text !== null && (inside || mainNames(text, folded(folder), targets));
  };

  const ask = async (name: string): Promise<boolean> => {
    for (const target of targets) {
      // From the folder of the target, and from the one above it, where the name is that of an index file's folder.
      const dir = posix.dirname(target);
      for (const from of [dir, posix.dirname(dir)]) {
        if (resolveSpecifier(posix.join(from, '_'), `./${name}`, targets).length > 0) return true;
      }
    }
    for (const folder of foldersNamed(name)) if (await loadsFolder(folder)) return true;
    return false;
  };

  const known = new Map<string, Promise<boolean>>();
  return (name) => {
    const key = folded(name);
    const answer = known.get(key) ?? ask(key);
    known.set(key, answer);
    return answer;
  };
}

/** What `work` gives; undefined where the time of the question is over before it ends. */
export function unlessLate<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T | undefined> {
  if (signal === undefined) return work;
  const late = new Promise<undefined>((resolve) => {
    if (signal.aborted) resolve(undefined);
    else signal.addEventListener('abort', () => resolve(undefined), { once: true });
  });
  return Promise.race([work, late]);
}

/**
 * Compare a list of users of `name` with a text search. The caller takes the snapshot first and the list after it. The
 * search gets that snapshot and gives back what changed since.
 */
export async function completeness(name: string | readonly string[], listed: Listed, deps: CompletenessDeps): Promise<Completeness> {
  const why = new Set<IncompleteReason>();
  const { snapshot, signal } = deps;
  const own = new Set(listed.own);
  const held = new Set([...listed.files, ...listed.own]);
  const names = [...new Set((typeof name === 'string' ? [name] : name).map((each) => each.normalize('NFC')))].filter((each) => each !== '');
  const searched = names.filter((each) => {
    if (each === UNNAMED) why.add('names_not_searched');
    else if ([...each.replace(/^#/, '')].length < SHORTEST_NAME) why.add('name_too_short');
    else return true;
    return false;
  });

  // Started before the search, so that it runs beside it. Undefined says that it failed.
  const looked = deps.notIndexed === undefined ? Promise.resolve([]) : deps.notIndexed().catch(() => undefined);
  const found: TextHits =
    searched.length === 0
      ? { hits: [], changed: [], cut: false, watermark: snapshot.watermark }
      : await deps.searchText(searched, { snapshot, files: COMPLETE_LIMITS.files, bytes: COMPLETE_LIMITS.bytes, signal });
  const added = await unlessLate(looked, signal);
  const changed = new Set([...found.changed, ...(added ?? [])]);
  let cut = found.cut || added === undefined;

  /** For each file beside the list, the lines of each name that it holds. */
  const named = new Map<string, Map<string, readonly number[]>>();
  for (const hit of found.hits) {
    if (held.has(hit.path)) continue;
    named.set(hit.path, (named.get(hit.path) ?? new Map<string, readonly number[]>()).set(hit.word, hit.lines));
  }
  for (const [file, words] of named) {
    await breathe();
    // What is not looked at stays: a place too many is examined, a place too few is lost.
    if (signal?.aborted === true) break;
    for (const [word, lines] of words) if (await takesAnother(deps, own, file, word, lines)) words.delete(word);
    if (words.size === 0) named.delete(file);
  }

  /** For each file beside the list, the lines of its loads that could take a target, and of those that could take anything. */
  const loading = new Map<string, number[]>();
  const anywhere = new Map<string, number[]>();
  const fits = couldLoad(deps, own);
  const known = signal?.aborted === true ? undefined : await deps.computed?.();
  const loadsOf = async (file: string): Promise<readonly ComputedLoad[]> =>
    known === undefined
      ? ((await deps.sourceOf(file))?.imports ?? [])
          .filter((site) => site.computed === true)
          .map((site) => ({ line: site.span.startLine, ...(site.fixedEnd === undefined ? {} : { fixedEnd: site.fixedEnd }) }))
      : (known.get(file) ?? []);
  for (const file of snapshot.files.keys()) {
    if (held.has(file) || changed.has(file)) continue;
    await breathe();
    if (signal?.aborted === true) {
      cut = true;
      break;
    }
    for (const load of await loadsOf(file)) {
      // Without a file of the targets there is nothing to compare an end with.
      const of = load.fixedEnd === undefined || own.size === 0 ? anywhere : (await fits(load.fixedEnd)) ? loading : undefined;
      of?.set(file, [...(of.get(file) ?? []), load.line + 1]);
    }
  }

  if (named.size > 0) why.add('name_found_in_text');
  if (loading.size > 0 || anywhere.size > 0) why.add('computed_path');
  if (listed.moreNames === true) why.add('more_names');
  if (listed.unknownNames === true) why.add('names_not_searched');
  if (listed.capped === true) why.add('list_capped');
  if (cut) why.add('search_cut');
  if (changed.size > 0) why.add('files_changed');
  if (listed.watermark !== undefined && listed.watermark.seq !== snapshot.watermark.seq) why.add('snapshot_moved');

  // A file that holds the name says more than one that only loads from a computed path, so it is chosen first. The chosen
  // ones are given in the order of their paths.
  const paths = [...[...named.keys()].sort(byText), ...[...loading.keys()].filter((file) => !named.has(file)).sort(byText)];
  const told = new Set(listed.told);
  const check: CheckPlace[] = [];
  for (const file of paths.slice(0, COMPLETE_LIMITS.check).sort(byText)) {
    const words = named.get(file);
    const loads = [...(loading.get(file) ?? []), ...(anywhere.get(file) ?? [])];
    const all = [...(words === undefined ? [] : [...words.values()].flat()), ...loads];
    const lines = [...new Set(all)].sort((a, b) => a - b);
    const text = words !== undefined && loads.length === 0 && !told.has(file) && (await inTextOnly(deps, file, [...words.keys()]));
    check.push({ path: file, lines, ...(text ? { inTextOnly: true } : {}) });
  }

  return {
    complete: why.size === 0,
    why: REASONS.filter((reason) => why.has(reason)),
    check,
    total: paths.length,
    computed: [...anywhere.keys()].filter((file) => !named.has(file) && !loading.has(file)).length,
    changed: [...changed].sort(byText),
    watermark: snapshot.watermark,
    cut: cut || paths.length > check.length,
  };
}
