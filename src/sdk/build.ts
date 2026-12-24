/**
 * The builds of the catalog's facts. Those of what a project installed are at the end of this file.
 *
 * The build of the Node facts a repository's range needs (SDK-01, D-04, RULE-16; ADR 33 decisions 1, 2 and 6,
 * Proposed): the newest release of every asked line, downloaded from nodejs.org to this machine. When it runs is the
 * caller's decision.
 *
 * A recheck is one conditional request for the release index. The releases it named are kept in the catalog, so that an
 * unchanged index still says what a missing line should hold. A document is parsed completely before the catalog is
 * touched and written in one transaction, and the older release of its line goes only after that. A source that fails is
 * listed with its reason and keeps the facts it gave before. A release the catalog already holds is not read again.
 */
import { setImmediate as nextTurn } from 'node:timers/promises';

import type { Catalog, SdkRecord, SdkSymbolRow } from '../fact-store/index.ts';
import type { Clock } from '../facts/index.ts';
import { sdkId } from './lookup.ts';
import { API_MAX_BYTES, API_TIMEOUT_MS, fetchNodeJson, INDEX_MAX_BYTES, INDEX_TIMEOUT_MS, NODE_HOST } from './node/fetch.ts';
import { parseNodeApi } from './node/parse.ts';
import { apiPath, NODE_INDEX_PATH, releasesByLine } from './node/releases.ts';
import { createInstalledPackages } from './typescript/installed.ts';
import type { InstalledPackages } from './typescript/installed.ts';
import { readTypescriptLib } from './typescript/library.ts';
import { readTypesPackages } from './typescript/types-packages.ts';

export interface BuildNodeFactsOptions {
  readonly catalog: Catalog;
  /**
   * The Node lines that are wanted, given the newest released major. They are built in the order given, each once, so
   * that a build that is cut short leaves out the last ones. Profiles and ranges are the caller's.
   */
  readonly linesFor: (newestMajor: number) => readonly number[];
  /** Told before each released line with what was done so far, so that a caller can act once the lines it waits for are behind. */
  readonly beforeLine?: ((line: number, soFar: BuildReport) => void) | undefined;
  readonly fetch?: typeof fetch | undefined;
  readonly clock: Clock;
  /** Aborting leaves complete lines only. */
  readonly signal?: AbortSignal | undefined;
}

export interface BuildReport {
  /** The ids of the SDKs that were downloaded and written. */
  readonly built: readonly string[];
  /** The ids of the SDKs that were already the newest release of their line. */
  readonly kept: readonly string[];
  /** One entry per source that gave nothing, or far less than it should: its URL and why. */
  readonly failed: readonly { readonly source: string; readonly reason: string }[];
}

/**
 * Which parser wrote the rows of the Node facts. A catalog keeps what it read, so raise this with every change that can
 * make `node/parse.ts`, `node/owners.ts`, `node/replacement.ts`, `node/stability.ts` or `node/releases.ts` give other
 * rows for the same document: the releases it holds are then downloaded and read again.
 */
export const NODE_PARSER_VERSION = 2;
/**
 * The same for the facts of installed packages: raise it with every change that can make `typescript/library.ts`,
 * `typescript/types-packages.ts` or `typescript/deprecated.ts` give other rows for the same files.
 */
const TYPESCRIPT_PARSER_VERSION = 1;
/** A kind with fewer rows than this on the line before says nothing by shrinking. */
const COMPARABLE_ROWS = 20;
const KINDS = ['class', 'method', 'property', 'event', 'instance-method', 'instance-property'];

const INDEX_URL = `${NODE_HOST}${NODE_INDEX_PATH}`;
/** The catalog's platform of the release list itself: one row per line, with its newest release in `added`. */
const RELEASES = 'node-releases';

interface Releases {
  readonly newest: number;
  of(line: number): string | undefined;
}

interface Found {
  readonly built: string[];
  readonly kept: string[];
  readonly failed: { source: string; reason: string }[];
}

/** One build, and whether it also answers a caller that arrived while it ran. */
interface Run {
  readonly report: BuildReport;
  answers(linesFor: BuildNodeFactsOptions['linesFor']): boolean;
}

const lineOf = (version: string): number => Number(version.split('.', 1)[0]);
const timeNow = (clock: Clock): string => new Date(clock.now()).toISOString();

const releaseRow = (line: number, release: string): SdkSymbolRow => ({
  key: String(line),
  kind: 'release_line',
  declaration: null,
  stability: null,
  stabilityFrom: null,
  note: null,
  replacement: null,
  added: [release],
  deprecated: [],
  removed: [],
  sourceUrl: INDEX_URL,
  privacyReason: null,
});

/** The releases of the last index that was read, with that index's validator. */
function storedReleases(catalog: Catalog): (Releases & { readonly etag: string | null }) | undefined {
  const [record] = catalog.sdks(RELEASES);
  if (record === undefined) return undefined;
  // Without a validator the list is sent again, for a newer parser to read.
  const etag = record.parser === NODE_PARSER_VERSION ? record.etag : null;
  return { newest: lineOf(record.version), etag, of: (line) => catalog.symbol(record.id, String(line))?.added[0] };
}

/** List a source that failed, and store the reason with what is known of it. */
function noteFailure(catalog: Catalog, found: Found, url: string, reason: string): void {
  const known = catalog.source(url);
  catalog.putSource({ url, etag: known?.etag ?? null, readAt: known?.readAt ?? null, sha256: known?.sha256 ?? null, lastFailure: reason });
  found.failed.push({ source: url, reason });
}

/** The releases as the index has them now, or undefined when it gave none, which is listed unless the caller aborted. */
async function readReleases(options: BuildNodeFactsOptions, found: Found): Promise<Releases | undefined> {
  const { catalog, clock, signal } = options;
  const stored = storedReleases(catalog);
  const got = await fetchNodeJson({
    path: NODE_INDEX_PATH,
    etag: stored?.etag,
    fetch: options.fetch,
    maxBytes: INDEX_MAX_BYTES,
    timeoutMs: INDEX_TIMEOUT_MS,
    signal,
  });
  if (signal?.aborted === true) return undefined;
  if (got.kind === 'failed') {
    noteFailure(catalog, found, INDEX_URL, got.reason);
    return undefined;
  }
  const readAt = timeNow(clock);
  if (got.kind === 'not_modified') {
    // Only a stored validator is sent, so there is a stored list.
    const sha256 = catalog.source(INDEX_URL)?.sha256 ?? null;
    catalog.putSource({ url: INDEX_URL, etag: stored?.etag ?? null, readAt, sha256, lastFailure: null });
    return stored;
  }

  const releases = releasesByLine(got.json);
  const newest = Math.max(...releases.keys());
  const version = releases.get(newest);
  if (version === undefined) {
    noteFailure(catalog, found, INDEX_URL, 'no_releases');
    return undefined;
  }
  const record = { id: `${RELEASES}:index`, platform: RELEASES, version, build: null, variant: null };
  const rows = [...releases].map(([line, release]) => releaseRow(line, release));
  catalog.replaceSdk({ ...record, sourceUrl: INDEX_URL, readAt, etag: got.etag, contentSha256: got.sha256, parser: NODE_PARSER_VERSION }, rows);
  catalog.putSource({ url: INDEX_URL, etag: got.etag, readAt, sha256: got.sha256, lastFailure: null });
  return { newest, of: (line) => releases.get(line) };
}

/** Put one line at `release`, downloading it when the catalog does not hold that release. */
async function buildLine(options: BuildNodeFactsOptions, found: Found, line: number, release: string): Promise<void> {
  const { catalog, clock, signal } = options;
  const id = `node:${release}`;
  const held = catalog.sdks('node').filter((sdk) => lineOf(sdk.version) === line);
  const older = held.filter((sdk) => sdk.id !== id);
  const dropOlder = (): void => {
    for (const sdk of older) catalog.removeSdk(sdk.id);
  };
  if (older.length < held.length) {
    // An earlier build may have been interrupted between writing this release and removing the one before.
    dropOlder();
    // What an earlier parser read stays until the download below has succeeded.
    if (held.some((sdk) => sdk.id === id && sdk.parser === NODE_PARSER_VERSION)) {
      found.kept.push(id);
      return;
    }
  }

  const path = apiPath(release);
  const url = `${NODE_HOST}${path}`;
  const got = await fetchNodeJson({ path, fetch: options.fetch, maxBytes: API_MAX_BYTES, timeoutMs: API_TIMEOUT_MS, signal });
  if (signal?.aborted === true) return;
  // No validator was sent, so no answer can say that nothing changed.
  if (got.kind !== 'ok') return noteFailure(catalog, found, url, got.kind === 'failed' ? got.reason : 'status');

  const readAt = timeNow(clock);
  const parsed = parseNodeApi(got.json, { version: release, sourceUrl: url, readAt });
  const before = Math.max(0, ...older.map((sdk) => catalog.symbolCount(sdk.id)));
  if ('error' in parsed || parsed.symbols.length * 2 < before) return noteFailure(catalog, found, url, 'not_an_api_document');

  catalog.replaceSdk({ ...parsed.sdk, etag: got.etag, contentSha256: got.sha256, parser: NODE_PARSER_VERSION }, parsed.symbols);
  dropOlder();
  catalog.putSource({ url, etag: got.etag, readAt, sha256: got.sha256, lastFailure: null });
  found.built.push(id);
}

/**
 * List each held line with far fewer rows of a kind than the line before it, which is what a document written in a shape
 * the parser does not know looks like. The line keeps what was read.
 */
function noteThinLines(catalog: Catalog, found: Found): void {
  const held = [...catalog.sdks('node')].sort((a, b) => lineOf(a.version) - lineOf(b.version));
  held.slice(1).forEach((sdk, at) => {
    const before = held[at] as SdkRecord;
    const thin = KINDS.some((kind) => {
      const had = catalog.symbolCount(before.id, kind);
      return had >= COMPARABLE_ROWS && catalog.symbolCount(sdk.id, kind) * 2 < had;
    });
    if (thin) found.failed.push({ source: sdk.sourceUrl, reason: 'fewer_rows_than_line_before' });
  });
}

async function run(options: BuildNodeFactsOptions): Promise<Run> {
  const { signal } = options;
  const aborted = (): boolean => signal?.aborted === true;
  const found: Found = { built: [], kept: [], failed: [] };
  const releases = aborted() ? undefined : await readReleases(options, found);
  const lines = new Set<number>();

  if (releases !== undefined) {
    for (const line of options.linesFor(releases.newest)) lines.add(line);
    let released = 0;
    for (const line of lines) {
      const release = releases.of(line);
      if (release === undefined) continue;
      options.beforeLine?.(line, found);
      released += 1;
      // A turn between lines, so that a long build does not hold up the process it runs in.
      await nextTurn();
      if (aborted()) break;
      await buildLine(options, found, line, release);
    }
    if (released === 0) found.failed.push({ source: INDEX_URL, reason: 'no_released_line' });
    if (!aborted()) noteThinLines(options.catalog, found);
  }

  return {
    report: found,
    answers: (linesFor) => !aborted() && (releases === undefined || linesFor(releases.newest).every((line) => lines.has(line))),
  };
}

/** The build that is running on each catalog of this process. */
const running = new WeakMap<Catalog, Promise<Run>>();

/**
 * Build what is missing of the lines `linesFor` asks for. A call made while a build runs on the same catalog takes that
 * build's report when it covers the lines this call needs, so that two starts make one set of requests; otherwise the
 * call runs after it.
 */
export async function buildNodeFacts(options: BuildNodeFactsOptions): Promise<BuildReport> {
  const { catalog } = options;
  for (let other = running.get(catalog); other !== undefined; other = running.get(catalog)) {
    const done = await other;
    if (done.answers(options.linesFor)) return done.report;
  }
  const mine = run(options).finally(() => running.delete(catalog));
  running.set(catalog, mine);
  return (await mine).report;
}

export interface BuildTypescriptFactsOptions {
  readonly catalog: Catalog;
  readonly projectRoot: string;
  /** `compilerOptions.lib` and `target` of the confirmed profile. */
  readonly lib: readonly string[] | null | undefined;
  readonly target: string | null | undefined;
  readonly clock: Clock;
}

/** As many type packages as `readTypesPackages` reads. */
const MAX_TYPE_PACKAGES = 200;

const typePackages = (installed: InstalledPackages): readonly string[] => installed.list('@types').slice(0, MAX_TYPE_PACKAGES);

/**
 * Put one SDK of an installed package in the catalog, unless it is there. The catalog is shared by every project of the
 * user and a project may change what it installed, so the content is part of the id: two projects share rows only when
 * they read the same.
 */
function storeInstalled(
  { catalog, clock }: BuildTypescriptFactsOptions,
  found: Found & { readonly sdks: string[] },
  sdk: SdkRecord,
  symbols: readonly SdkSymbolRow[],
): void {
  const content = sdk.contentSha256.slice(0, 16);
  const variant = sdk.variant === null ? content : `${sdk.variant}.${content}`;
  const [version = sdk.version, build = null] = sdk.version.split('+');
  const id = sdkId({ platform: sdk.platform, version, build, variant });
  if (catalog.sdks(sdk.platform).some((held) => held.id === id && held.parser === TYPESCRIPT_PARSER_VERSION)) {
    found.kept.push(id);
  } else {
    catalog.replaceSdk({ ...sdk, id, variant, readAt: timeNow(clock), parser: TYPESCRIPT_PARSER_VERSION }, symbols);
    found.built.push(id);
  }
  found.sdks.push(id);
}

/**
 * The facts of the compiler and the type packages a project installed (SDK-02, D-08; ADR 33, Proposed), read on this
 * machine: no network is used and nothing is started. `sdks` are the ids that apply to these installed versions. A
 * source that gives nothing is listed and does not stop the others.
 */
export async function buildTypescriptFacts(options: BuildTypescriptFactsOptions): Promise<BuildReport & { readonly sdks: readonly string[] }> {
  const { projectRoot, lib, target } = options;
  const installed = createInstalledPackages(projectRoot);
  const found = { built: [] as string[], kept: [] as string[], failed: [] as { source: string; reason: string }[], sdks: [] as string[] };

  const library = await readTypescriptLib({ installed, lib, target, platform: process.platform, arch: process.arch });
  if ('missing' in library) found.failed.push({ source: 'npm:typescript', reason: library.missing });
  else if (library.symbols.length === 0) found.failed.push({ source: library.sdk.sourceUrl, reason: 'not_readable' });
  else {
    storeInstalled(options, found, library.sdk, library.symbols);
    // Some of what `lib` names was not read, so the facts stored above are not all of them.
    if (library.unread > 0) found.failed.push({ source: library.sdk.sourceUrl, reason: 'not_readable' });
  }

  for (const { sdk, symbols, unread } of await readTypesPackages({ installed })) {
    await nextTurn();
    if (symbols.length === 0 && unread > 0) found.failed.push({ source: sdk.sourceUrl, reason: 'not_readable' });
    else storeInstalled(options, found, sdk, symbols);
  }
  // A package whose package file gives no version is left out above without a word.
  for (const name of typePackages(installed)) {
    if (installed.find(`@types/${name}`) === null) found.failed.push({ source: `npm:@types/${name}`, reason: 'not_readable' });
  }
  return found;
}

/**
 * Which versions of the compiler and the type packages a project has installed, from their package files alone. It
 * changes with an install, an upgrade or a removal, and no declaration is read for it.
 */
export function typescriptInstall(projectRoot: string): string {
  const installed = createInstalledPackages(projectRoot);
  const compiler = installed.find('typescript');
  // TypeScript 7 keeps its library in a package for the platform.
  const native = compiler === null ? null : installed.find(`@typescript/typescript-${process.platform}-${process.arch}`, compiler.dir);
  const types = typePackages(installed).map((name) => [name, installed.find(`@types/${name}`)?.version ?? null]);
  return JSON.stringify([compiler?.version ?? null, native?.version ?? null, types]);
}
