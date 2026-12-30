/**
 * What a list of users may miss (D-15, MAP-19). The list comes from the index, which does not follow every way of taking
 * a name. So a whole-word text search for the name runs over the indexed files, and what it finds beside the list is named
 * as places to examine. A text match is never a user. Files that load a module from a computed path are named too, since
 * such a file can use the name without holding it.
 *
 * The files are text of a repository, which is not trusted: names are compared as they are, no pattern is built from one,
 * and the result holds paths and numbers of lines, never a text of a file.
 */
import { resolveSpecifier } from '../fact-store/index.ts';
import type { Watermark } from '../facts/index.ts';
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
   * For each file that loads a module from a computed path, the lines of those loads, counted from 0, in one read.
   * Without it, or where it gives nothing, `sourceOf` is asked for each file.
   */
  readonly computed?: (() => Promise<ReadonlyMap<string, readonly number[]> | undefined>) | undefined;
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

  const found: TextHits =
    searched.length === 0
      ? { hits: [], changed: [], cut: false, watermark: snapshot.watermark }
      : await deps.searchText(searched, { snapshot, files: COMPLETE_LIMITS.files, bytes: COMPLETE_LIMITS.bytes, signal });
  const changed = new Set(found.changed);
  let cut = found.cut;

  /** For each file beside the list, the lines of each name that it holds. */
  const named = new Map<string, Map<string, readonly number[]>>();
  for (const hit of found.hits) {
    if (held.has(hit.path)) continue;
    named.set(hit.path, (named.get(hit.path) ?? new Map<string, readonly number[]>()).set(hit.word, hit.lines));
  }
  for (const [file, words] of named) {
    // What is not looked at stays: a place too many is examined, a place too few is lost.
    if (signal?.aborted === true) break;
    for (const [word, lines] of words) if (await takesAnother(deps, own, file, word, lines)) words.delete(word);
    if (words.size === 0) named.delete(file);
  }

  const computed = new Map<string, readonly number[]>();
  const known = signal?.aborted === true ? undefined : await deps.computed?.();
  const startsOf = async (file: string): Promise<readonly number[]> =>
    known === undefined
      ? ((await deps.sourceOf(file))?.imports ?? []).filter((site) => site.computed === true).map((site) => site.span.startLine)
      : (known.get(file) ?? []);
  for (const file of snapshot.files.keys()) {
    if (held.has(file) || changed.has(file)) continue;
    if (signal?.aborted === true) {
      cut = true;
      break;
    }
    const lines = (await startsOf(file)).map((line) => line + 1);
    if (lines.length > 0) computed.set(file, lines);
  }

  if (named.size > 0) why.add('name_found_in_text');
  if (computed.size > 0) why.add('computed_path');
  if (listed.moreNames === true) why.add('more_names');
  if (listed.unknownNames === true) why.add('names_not_searched');
  if (listed.capped === true) why.add('list_capped');
  if (cut) why.add('search_cut');
  if (changed.size > 0) why.add('files_changed');
  if (listed.watermark !== undefined && listed.watermark.seq !== snapshot.watermark.seq) why.add('snapshot_moved');

  // A file that holds the name says more than one that only loads from a computed path, so it is chosen first. A large
  // repository has hundreds of the second kind. The chosen ones are given in the order of their paths.
  const paths = [...[...named.keys()].sort(byText), ...[...computed.keys()].filter((file) => !named.has(file)).sort(byText)];
  const told = new Set(listed.told);
  const check: CheckPlace[] = [];
  for (const file of paths.slice(0, COMPLETE_LIMITS.check).sort(byText)) {
    const words = named.get(file);
    const all = [...(words === undefined ? [] : [...words.values()].flat()), ...(computed.get(file) ?? [])];
    const lines = [...new Set(all)].sort((a, b) => a - b);
    const text = words !== undefined && !computed.has(file) && !told.has(file) && (await inTextOnly(deps, file, [...words.keys()]));
    check.push({ path: file, lines, ...(text ? { inTextOnly: true } : {}) });
  }

  return {
    complete: why.size === 0,
    why: REASONS.filter((reason) => why.has(reason)),
    check,
    total: paths.length,
    changed: [...changed].sort(byText),
    watermark: snapshot.watermark,
    cut: cut || paths.length > check.length,
  };
}
