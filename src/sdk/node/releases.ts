/**
 * Which release of each Node line is the newest (SDK-01, D-04). The release index is downloaded, so it is untrusted:
 * only an entry's own `version` of the form `v<major>.<minor>.<patch>` counts. A release candidate, a nightly build and
 * an entry of another shape are left out.
 */

export const NODE_INDEX_PATH = '/dist/index.json';

/** Where the API data of one release is. A pinned release never changes, so what is cited stays. */
export const apiPath = (version: string): string => `/docs/v${version}/api/all.json`;

/** No Node line is near 999, which also bounds what a caller walks over. */
const RELEASE = /^v(\d{1,3})\.(\d{1,4})\.(\d{1,4})$/;

const byVersion = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true });

/** Every line the index has a release of, with its newest one. */
export function releasesByLine(index: unknown): ReadonlyMap<number, string> {
  const newest = new Map<number, string>();
  for (const entry of Array.isArray(index) ? index : []) {
    if (typeof entry !== 'object' || entry === null || !Object.hasOwn(entry, 'version')) continue;
    const { version } = entry as { readonly version: unknown };
    const found = typeof version === 'string' ? RELEASE.exec(version) : null;
    if (found === null) continue;
    const [, major, minor, patch] = found;
    const line = Number(major);
    const release = `${String(line)}.${String(minor)}.${String(patch)}`;
    const known = newest.get(line);
    if (known === undefined || byVersion(known, release) < 0) newest.set(line, release);
  }
  return newest;
}

/** The newest release of each of `lines`. A line without a release is not in the answer. */
export function newestPerLine(index: unknown, lines: Iterable<number>): ReadonlyMap<number, string> {
  const releases = releasesByLine(index);
  const asked = new Map<number, string>();
  for (const line of lines) {
    const release = releases.get(line);
    if (release !== undefined) asked.set(line, release);
  }
  return asked;
}
