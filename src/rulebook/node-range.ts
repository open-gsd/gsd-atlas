/**
 * Whether a Node API is in every version an `engines` range allows (PROF-06; the Open GSD team's decision D-07 in
 * 05-CONTEXT.md). Node back-ports APIs to older lines, so its "added" versions are read line by line. Where a list can
 * be read two ways, the reading that reports less is taken: a miss is better than a false report.
 */
import { coerce, compare, intersects, minVersion, valid, validRange } from 'semver';

export type Availability =
  | { readonly state: 'present' }
  /** One entry per Node line that lacks the API or a part of it, lowest first: `23.x`, `>=a <b` or `>=a`. */
  | { readonly state: 'absent'; readonly lacking: readonly string[] }
  | { readonly state: 'unknown' };

/** The `added` version of an API that was there from the start, or that no document says when it came: it is before every range. */
export const SINCE_EVER = '0.0.0';

/** The longest declared range that is parsed: it is repository text. */
const MAX_DECLARED = 256;
/** The longest range that is parsed at all. A narrowed range is longer than the declared one it came from. */
const MAX_RANGE = 4096;
/** No Node line is near this. A higher one is no version, which also bounds the walk over the lines. */
const MAX_MAJOR = 999;

interface Range {
  readonly text: string;
  readonly alternatives: readonly string[];
  /** The major of the lowest version the range allows. */
  readonly lowest: number;
}

/** Undefined for no range, one that cannot be read, and one that allows nothing. */
function rangeOf(text: string | null): Range | undefined {
  if (text === null || text.length > MAX_RANGE || text.trim() === '') return undefined;
  const normal = validRange(text);
  if (normal === null) return undefined;
  const lowest = minVersion(normal);
  return lowest === null ? undefined : { text: normal, alternatives: normal.split('||'), lowest: lowest.major };
}

interface Release {
  readonly major: number;
  readonly version: string;
}

/** The releases a list names, lowest first, a prerelease as its release; undefined when an entry is no version. */
function releasesOf(list: readonly string[]): readonly Release[] | undefined {
  const releases: Release[] = [];
  for (const text of list) {
    const release = valid(text) === null ? null : coerce(text);
    if (release === null || release.major > MAX_MAJOR) return undefined;
    releases.push(release);
  }
  return releases.sort((a, b) => compare(a.version, b.version));
}

/** The first and the last release of each line. */
function linesOf(releases: readonly Release[]): ReadonlyMap<number, { readonly first: string; readonly last: string }> {
  const lines = new Map<number, { first: string; last: string }>();
  for (const { major, version } of releases) lines.set(major, { first: lines.get(major)?.first ?? version, last: version });
  return lines;
}

/** The lowest version of `range` from `from` on and below `to`, or null when the range does not reach that part. */
function firstIn(range: Range, from: string, to?: string): string | null {
  const part = to === undefined ? `>=${from}` : `>=${from} <${to}`;
  if (!intersects(range.text, part)) return null;
  const firsts = range.alternatives.flatMap((alternative) => minVersion(`${alternative} ${part}`)?.version ?? []);
  return firsts.sort(compare)[0] ?? null;
}

/**
 * From which version each line has the API, null for a line that has none of it. A line above the listed ones has all
 * of it, and so has, for a list that is not a clean back-port list, a line the list skips.
 */
function startsOf(added: readonly Release[], oldest: Release, newest: Release, lowest: number): (major: number) => string | null {
  const lines = linesOf(added);
  // Node 0.x beside a later line: the later entries record changes to an API that was there all along.
  const sinceTheStart = oldest.major === 0 && newest.major > 0;
  const twoOnOneLine = [...lines.values()].some(({ first, last }) => first !== last);
  const fillsGaps = twoOnOneLine || oldest.major < lowest - 1;
  return (major) => {
    const begin = `${String(major)}.0.0`;
    if (sinceTheStart && major > 0) return begin;
    const listed = lines.get(major);
    if (listed !== undefined) return listed.first;
    return major > newest.major || (major > oldest.major && fillsGaps) ? begin : null;
  };
}

/** The versions of `range` that lack the API. */
function lackingIn(range: Range, added: readonly Release[], oldest: Release, removed: readonly Release[]): string[] {
  const newest = added.at(-1) ?? oldest;
  const startOf = startsOf(added, oldest, newest, range.lowest);
  const additions = linesOf(added);
  const removals = linesOf(removed);
  const last = removed.at(-1);
  // The highest removal holds for every later line too, unless the API is listed as added again after it.
  const from = last === undefined ? undefined : removals.get(last.major)?.first;
  const open = last !== undefined && from !== undefined && compare(newest.version, from) < 0 ? { major: last.major, from } : undefined;
  const lacking: string[] = [];
  const part = (begin: string, end: string): void => {
    const first = firstIn(range, begin, end);
    if (first !== null) lacking.push(`>=${first} <${end}`);
  };
  for (let major = range.lowest; major <= Math.max(newest.major, last?.major ?? 0); major += 1) {
    const begin = `${String(major)}.0.0`;
    const next = `${String(major + 1)}.0.0`;
    const start = startOf(major);
    if (start === null) {
      if (firstIn(range, begin, next) !== null) lacking.push(`${String(major)}.x`);
      continue;
    }
    if (start !== begin) part(begin, start);
    const removal = removals.get(major)?.first;
    if (removal === undefined || major === open?.major) continue;
    const addedAgain = additions.get(major)?.last;
    if (addedAgain === undefined || compare(addedAgain, removal) < 0) part(removal, next);
  }
  const first = open === undefined ? null : firstIn(range, open.from);
  if (first !== null) lacking.push(`>=${first}`);
  return lacking;
}

/**
 * Where an API with these `added` and `removed` versions is missing in `engines`. Unknown, never absent, when the range
 * or the version lists say nothing that can be read.
 */
export function availabilityOver(input: {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly engines: string | null;
}): Availability {
  const range = rangeOf(input.engines);
  const added = releasesOf(input.added);
  const removed = releasesOf(input.removed);
  const oldest = added?.[0];
  if (range === undefined || added === undefined || removed === undefined || oldest === undefined) return { state: 'unknown' };
  const lacking = lackingIn(range, added, oldest, removed);
  return lacking.length === 0 ? { state: 'present' } : { state: 'absent', lacking };
}

/**
 * The range the repository promises: its declared `engines` range, at or above the floor a person confirmed. The floor
 * alone when the declared range is missing, cannot be read or ends below it; null when neither gives a range.
 */
export function effectiveRange(input: { readonly declared: string | null; readonly floor: string | null }): string | null {
  const declared = input.declared !== null && input.declared.length <= MAX_DECLARED ? rangeOf(input.declared) : undefined;
  const floor = input.floor === null ? null : valid(input.floor);
  if (floor === null) return declared?.text ?? null;
  const atFloor = `>=${floor}`;
  const narrowed = (declared?.alternatives ?? [])
    .map((alternative) => `${alternative} ${atFloor}`)
    .filter((alternative) => minVersion(alternative) !== null);
  return narrowed.length === 0 ? atFloor : validRange(narrowed.join('||'));
}

/** The Node majors `engines` reaches, up to the newest known one; none for no range or one that cannot be read. */
export function linesIn(engines: string | null, newestMajor: number): readonly number[] {
  const range = rangeOf(engines);
  if (range === undefined) return [];
  const lines: number[] = [];
  for (let major = range.lowest; major <= Math.min(newestMajor, MAX_MAJOR); major += 1) {
    if (intersects(range.text, `${String(major)}.x`)) lines.push(major);
  }
  return lines;
}

/**
 * Every major from the lowest one `engines` reaches up to the newest known one; none when `linesIn` gives none. The lines
 * above a range are needed too: that an API came after the range is said by them alone.
 */
export function linesFrom(engines: string | null, newestMajor: number): readonly number[] {
  const lowest = linesIn(engines, newestMajor)[0];
  if (lowest === undefined) return [];
  return Array.from({ length: Math.min(newestMajor, MAX_MAJOR) - lowest + 1 }, (_, index) => lowest + index);
}

/**
 * The one line that is read below a range, for a range above it. Atlas reads it for what to use instead of an API that
 * Node removed: the newer documents say in their list of deprecations that the API is gone, and often only a document
 * that still has it names the replacement. Line 20 is enough: among the documents from line 18 on, it alone names every
 * replacement that the later ones no longer give. It is a fixed line, so two machines read the same one.
 */
const OLDER_LINE = 20;

/**
 * The lines below what `engines` needs that are read too: line 20 for a range above it, else none. No verdict rests on
 * them, so a range is judged without them; only the approved way of a removed API can then be the general one.
 */
export function linesBefore(engines: string | null, newestMajor: number): readonly number[] {
  const lowest = linesIn(engines, newestMajor)[0];
  return lowest !== undefined && lowest > OLDER_LINE ? [OLDER_LINE] : [];
}
