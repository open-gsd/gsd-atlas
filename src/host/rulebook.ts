/**
 * The resident host's Rulebook (ADR 31 and ADR 32, both Proposed): it turns an event into file changes and has them
 * judged. It opens the SDK catalog at the first edit, reads the file as it stands through the confined Source Tree, and
 * judges with Atlas's own built-in grammars only, so a repository or an npm module can not decide a block. The rules of
 * the repository and the shared folder come from the rule sets, which ask git only when HEAD moved. It uses no network.
 *
 * What it can not prove never blocks: missing facts, a catalog that can not be opened and content that does not parse are
 * rules left unchecked, with the reason. Calls for one event share one judgement while it runs, since the Guide reads its
 * ledger before and after it waits and two calls at the same time would otherwise both judge.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';

import { openCatalog } from '../fact-store/index.ts';
import type { Catalog, SdkRecord, SdkSymbolRow } from '../fact-store/index.ts';
import { systemClock } from '../facts/index.ts';
import type { Clock } from '../facts/index.ts';
import type { GrammarEngine } from '../grammar-engine/index.ts';
import { eventKey } from '../guide/index.ts';
import type { GuideDeps, JudgedBreak, TellEvent } from '../guide/index.ts';
import { resolveModules } from '../lang/index.ts';
import {
  PROFILE_CONCEPT_PATH,
  PROJECT_PLATFORM,
  PROTECTED_RULE_ID,
  SINCE_EVER,
  applicableRules,
  builtinFamilies,
  createUseAnalyser,
  effectiveRange,
  emptyRuleSet,
  holdersOfKey,
  isCodeFile,
  judge,
  kept,
  linesBefore,
  linesFrom,
  linesIn,
  protectedFindings,
  withTypeFacts,
} from '../rulebook/index.ts';
import type {
  ApiFacts,
  ApiUse,
  FactsPort,
  FileChange,
  Finding,
  JudgeInput,
  LintPort,
  ProfileReading,
  ProtectedPlaces,
  RuleSet,
  UncheckedReason,
  UseAnalyser,
} from '../rulebook/index.ts';
import { LISTED_KIND, REMOVED_KIND, builtinSince, stabilityAcross } from '../sdk/index.ts';
import { applyChange } from './changes.ts';
import type { FileFindings, FoundUse, LeftFile } from './diff-check.ts';
import { fromRoot } from './guide.ts';
import { createKeptAnswers } from './kept-answers.ts';
import { projectFs } from './profile.ts';
import type { Resolved } from './route.ts';
import type { RuleSets } from './rules.ts';
import type { HostOptions } from './types.ts';

/** The answer of the Guide's judge port. */
type Judged = NonNullable<Awaited<ReturnType<NonNullable<GuideDeps['judge']>>>>;

/**
 * `failed`: the grammar engine threw during the judgement, so letting the action through says nothing about it. `left`:
 * the files as the event would leave them, for a judgement of an event.
 */
export type HostJudged = Judged & { readonly failed?: true; readonly left?: readonly LeftFile[] };

/** What only a check of a diff brings to a judgement (plan 05-31). No edit, command or Stop gives any of it (D-47). */
export interface DiffExtras {
  /** The project's linter. It is asked in the full lane only. */
  readonly lint?: LintPort;
  /** Code files of the diff that were not read, by why: too large, or a text that could not be had. */
  readonly tooLarge?: readonly string[];
  readonly unparsed?: readonly string[];
  /** The rule sets of this judgement, in place of the composed ones. Nothing is noted of them. */
  readonly ruleSets?: Pick<RuleSets, 'forRepository'>;
}

/** `older`: the items of `advice` that are uses which were there before the change, the same objects. */
export type DiffJudged = HostJudged & { readonly older?: Judged['breaks'] };

/** How long a call waits for another's judgement of the same event, and the longest a running one is shared. */
export const SHARED_JUDGEMENT_MS = 1000;

export interface HostRulebook {
  /**
   * What the rules say about `event` under `profile`. Undefined: there was nothing that could be judged. A call for an
   * event that is being judged gets that judgement, or judges for itself once it has run for `SHARED_JUDGEMENT_MS`.
   */
  judgeEvent(repo: Resolved, event: TellEvent, profile: ProfileReading): Promise<HostJudged | undefined>;
  /** What the rules say about these texts before and after, under `profile`: what grew over all of them is a break. */
  judgeChanges(repo: Resolved, changes: readonly FileChange[], profile: ProfileReading, lane: JudgeInput['lane'], extras?: DiffExtras): Promise<DiffJudged>;
  /**
   * Every use in `content`, as the file at `path`, that a rule would block, and every one of a global that browsers have
   * too where it only advises, one entry for each use, and the rules that could not tell; a use an exception allows is not
   * one. Without a content or a path, see `FileFindings`. `look` is one object for the calls of one look at a working
   * tree: the rules are read once for all of them.
   */
  findingsOf(repo: Resolved, path: string | null, content: string | null, profile: ProfileReading, look?: object): Promise<FileFindings>;
  /**
   * What can be said of `event` before the grammars are loaded: the protected files are protected, and the other rules of
   * its code files are unchecked. It is `failed`, so the same event is judged anew.
   */
  judgeUnread(repo: Resolved, event: TellEvent, profile: ProfileReading): Promise<HostJudged>;
  /**
   * A look at the worktree of `repo` asks `findingsOf` of `files`, and of `changed` files that its sessions changed, so
   * that the answers are kept for all of them, however many they are.
   */
  keepAnswersFor(repo: Resolved, files: readonly string[], changed: number): void;
  close(): Promise<void>;
}

export interface ComposeRulebookOptions {
  readonly engine: GrammarEngine;
  readonly roots: HostOptions['roots'];
  /** Where the SDK catalog is. */
  readonly catalogFile: string;
  /** The SDKs of the repository's installed compiler and type packages. Absent or null: their facts are not there. */
  typesOf?(repo: Resolved): readonly string[] | null;
  /** The rules of the repository and the shared folder. Absent: the built-in rules alone. */
  readonly ruleSets?: Pick<RuleSets, 'forRepository' | 'reviewed' | 'sharedDir'>;
  /** Ends the sharing of a judgement, and says what day it is. Default: the system clock. */
  readonly clock?: Pick<Clock, 'after' | 'now'>;
  /** How many answers of `findingsOf` are kept. Default: `KEPT_ANSWERS`. */
  readonly keptAnswers?: number;
}

/** An answer of `findingsOf` as it is kept: each finding once, with how often the text uses it. No text of a file. */
interface KeptAnswer {
  readonly found: readonly { readonly use: FoundUse; readonly times: number }[];
  readonly unchecked: Judged['unchecked'];
  readonly loaded?: readonly string[];
}

/** The reasons that say the facts were not there: an answer that lists one is asked again. */
const WITHOUT_FACTS: ReadonlySet<UncheckedReason> = new Set(['sdk_facts_missing', 'catalog_unavailable']);

const digestOf = (text: string): string => createHash('sha256').update(text).digest('base64');

/** A folder name inside the user's directory that is never a repository, so the module scan reads the built-ins alone. */
const NO_REPOSITORY = '.diagnostics-no-repository';

/** A finding in the Guide's words. The Guide counts redirects on `target`, and an escalation gives `allow`. */
const told = (finding: Finding): Judged['breaks'][number] => {
  const { rule, approved_way, facts, path: target, key, allow, draft } = withoutUnapprovedWords(finding);
  return { rule, approved_way, facts, target, key, allow, ...(draft === undefined ? {} : { draft }) };
};

/**
 * A hand-written rule that no person approved is repository text: its title, approved way, example and sources are not
 * given as Atlas's own (T-05-78, T-05-101). The finding names the rule and how a person reads it; `ask how` has the words
 * in `untrusted_text`.
 */
function withoutUnapprovedWords(finding: Finding): Finding {
  const { rule, facts } = finding;
  if (rule.enforced_as !== 'authored' || rule.verified_by !== undefined) return finding;
  return {
    ...finding,
    rule: { ...rule, title: 'A rule that no person has approved' },
    approved_way: { text: `No person has approved ${rule.id}, so its words are not repeated here. A person reads them with \`gsd-atlas rules\`.` },
    // The first fact is Atlas's own: the use itself. The others quote what the rule cites.
    facts: facts.slice(0, 1),
  };
}

/** What is said of a code file too large to read: every built-in rule that reads a file's text could not be checked. */
const TOO_LARGE = builtinFamilies('node')
  .map((family) => ({ rule_id: family.id, reason: 'file_too_large' as const }))
  .sort((a, b) => (a.rule_id < b.rule_id ? -1 : 1));

const todayBy = (clock: Pick<Clock, 'now'>): string => new Date(clock.now()).toISOString().slice(0, 10);

type NodeCatalog = Pick<Catalog, 'sdks' | 'modules' | 'symbolAcross'>;

/** What one Node line's document says of one key. */
interface Documented {
  readonly sdk: SdkRecord;
  readonly symbol: SdkSymbolRow;
}

const majorOf = (version: string): number => Number(version.split('.', 1)[0]);
const newestFirst = (a: SdkRecord, b: SdkRecord): number => b.version.localeCompare(a.version, 'en', { numeric: true });

/**
 * The versions that added and removed an API, over every document given. `reached` are the lines the range reaches. The
 * document of one of them that names only older lines had the API from its start. One that names no version says nothing
 * of its line, and then nothing is known. A line of the range whose document does not head the API, and that no document
 * names, had it from its start too when a newer line's document names only lines before it.
 */
function versionsOf(documented: readonly Documented[], reached: readonly number[]): Pick<ApiFacts, 'added' | 'removed'> {
  const added = new Set(documented.flatMap(({ symbol }) => symbol.added));
  const removed = new Set(documented.flatMap(({ symbol }) => symbol.removed));
  const listed = new Set([...added].map(majorOf));
  for (const { sdk, symbol } of documented) {
    const line = majorOf(sdk.version);
    if (!reached.includes(line) || listed.has(line) || added.size === 0) continue;
    if (symbol.added.length === 0) return { added: [], removed: [] };
    if (symbol.added.every((version) => majorOf(version) < line)) added.add(`${String(line)}.0.0`);
  }
  const headed = new Set(documented.map(({ sdk }) => majorOf(sdk.version)));
  for (const line of reached) {
    if (listed.has(line) || headed.has(line)) continue;
    const wasThere = documented.some(
      ({ sdk, symbol }) => majorOf(sdk.version) > line && symbol.added.length > 0 && symbol.added.every((version) => majorOf(version) < line),
    );
    if (wasThere) added.add(`${String(line)}.0.0`);
  }
  return { added: [...added], removed: [...removed] };
}

/** The majors of `wanted` that a stored list of releases names. Without a list, or with one that names none, all. */
function releasedOf(catalog: NodeCatalog, wanted: readonly number[]): readonly number[] {
  const named = wanted.filter((major) => catalog.symbolAcross('node-releases', String(major)).some(({ symbol }) => symbol !== undefined));
  return named.length === 0 ? wanted : named;
}

/**
 * The facts the judge asks for, for a project whose range is `engines` (ADR 33, Proposed), read one name at a time and
 * kept. With a range, no line below the lowest one it reaches has a say, and only the lines it reaches give a level, so
 * that what else of the older ones the catalog holds changes nothing. The newer lines say where an API is missing, and
 * what each of them says of its level is carried beside it (`later`, D-62). Without a range every held line counts.
 *
 * Node removes APIs, and only its list of deprecations still names one then (D-55). What that list alone says of a name
 * counts only where no line has an entry of its own for it. A removal that it tells counts when its line is newer than
 * every line that documents the name, so that a line that documents it again takes back what older ones say. One line
 * below the range has one say more: what to use instead of an API that is gone.
 */
export function factsFrom(catalog: NodeCatalog, engines: string | null): FactsPort {
  const held = [...catalog.sdks('node')].sort(newestFirst);
  const released = catalog.sdks('node-releases')[0]?.version;
  const newestMajor = Math.max(0, ...held.map(({ version }) => majorOf(version)), ...(released === undefined ? [] : [majorOf(released)]));
  const reached = linesIn(engines, newestMajor);
  const needed = releasedOf(catalog, linesFrom(engines, newestMajor));
  const lowest = reached[0];
  const older = linesBefore(engines, newestMajor);
  const counts = ({ version }: SdkRecord): boolean => engines === null || (lowest !== undefined && majorOf(version) >= lowest);
  const own = ({ version }: SdkRecord): boolean => engines === null || reached.includes(majorOf(version));
  // Newer than every line of the range. Without a range, or a released line in it, none is.
  const highest = reached.length === 0 ? Infinity : Math.max(...reached);
  const newer = ({ version }: SdkRecord): boolean => majorOf(version) > highest;
  // Without a line of the range no level is known, so nothing is ready to judge with.
  const ready = held.some(own) ? held.filter(counts).map(({ version }) => majorOf(version)) : [];
  // The line a level of a page must be agreed by: the lowest of the range, or the newest one without a range.
  const lowestMajor = lowest ?? ready[0] ?? 0;
  const modules = new Set(catalog.modules('node'));
  const apis = new Map<string, ApiFacts | null>();
  const globals = new Map<string, boolean>();
  const imported = new Map<string, boolean>();

  const across = (key: string) =>
    catalog
      .symbolAcross('node', key)
      .filter(({ sdk }) => counts(sdk))
      .sort((a, b) => newestFirst(a.sdk, b.sdk));
  const documentedIn = (entries: ReturnType<typeof across>): Documented[] =>
    entries.flatMap(({ sdk, symbol }) => (symbol === undefined ? [] : [{ sdk, symbol }]));

  /**
   * The rows of `key`, newest line first. `entries` has one for every counted line, with the symbol only where the row
   * documents the key: a row of a page, else one that the list of deprecations alone gives. `removals` are the rows that
   * say Node removed it, of the lines newer than every one that documents it.
   */
  function rowsOf(key: string) {
    const all = across(key);
    const onPage = ({ kind }: SdkSymbolRow): boolean => kind !== LISTED_KIND && kind !== REMOVED_KIND;
    const paged = all.some(({ symbol }) => symbol !== undefined && onPage(symbol));
    const documents = (symbol: SdkSymbolRow): boolean => (paged ? onPage(symbol) : symbol.kind === LISTED_KIND);
    const entries = all.map(({ sdk, symbol }) => ({ sdk, symbol: symbol !== undefined && documents(symbol) ? symbol : undefined }));
    const documented = documentedIn(entries);
    const newest = documented[0] === undefined ? 0 : majorOf(documented[0].sdk.version);
    const removals = documentedIn(all).filter(({ sdk, symbol }) => symbol.kind === REMOVED_KIND && majorOf(sdk.version) > newest);
    return { entries, documented, removals };
  }
  const headed = (key: string): boolean => rowsOf(key).documented.length > 0;
  const removedBy = (removals: readonly Documented[]): string[] => [...new Set(removals.flatMap(({ symbol }) => symbol.removed))];

  /** What to use instead of `key` as a line below the range names it, the newest of them first. */
  const namedBefore = (key: string): string | null =>
    catalog
      .symbolAcross('node', key)
      .filter(({ sdk }) => older.includes(majorOf(sdk.version)))
      .sort((a, b) => newestFirst(a.sdk, b.sdk))
      .flatMap(({ symbol }) => symbol?.replacement ?? [])[0] ?? null;

  /** An API that only the lists of deprecations still name. Its note and its citation are those of the newest of them. */
  function goneFacts(key: string, removals: readonly Documented[]): ApiFacts | null {
    const [newest] = removals;
    if (newest === undefined) return null;
    const { sdk, symbol } = newest;
    return {
      added: [SINCE_EVER],
      removed: removedBy(removals),
      stability: null,
      stability_from: null,
      note: symbol.note,
      replacement: removals.flatMap((each) => each.symbol.replacement ?? [])[0] ?? namedBefore(key),
      version: sdk.version,
      source: symbol.sourceUrl,
      read_at: sdk.readAt,
      lower_bound: false,
      gone: true,
    };
  }
  const isModule = (name: string): boolean => modules.has(name) && (engines === null || kept(imported, name, () => headed(`node:${name}`)));

  function read(key: string): ApiFacts | null {
    const { entries, documented, removals } = rowsOf(key);
    const newest = documented[0];
    if (newest === undefined) return goneFacts(key, removals);
    const module = key.replace(/#.*$/s, '');
    const pages = module === key ? undefined : new Map(rowsOf(module).entries.map(({ sdk, symbol }) => [sdk.id, symbol]));
    const lineOf = ({ sdk, symbol }: (typeof entries)[number]) => ({ version: sdk.version, row: symbol, page: pages === undefined ? symbol : pages.get(sdk.id) });
    const level = stabilityAcross(entries.filter(({ sdk }) => own(sdk)).map(lineOf), { lowestMajor });
    // Each newer line on its own, read as a level is read, and whether it has an entry of the API at all.
    const later = entries
      .filter(({ sdk }) => newer(sdk))
      .map((entry) => ({
        stability: stabilityAcross([lineOf(entry)], { lowestMajor: majorOf(entry.sdk.version) }).stability,
        version: entry.sdk.version,
        source: entry.symbol?.sourceUrl ?? '',
        read_at: entry.sdk.readAt,
        ...(entry.symbol === undefined ? { absent: true as const } : {}),
      }));
    // What is cited, and gives note and replacement: the document of the level, else the newest of the range's own lines.
    // With none of those, the newest line that has the API is cited, and it gives neither.
    const inRange = documented.filter((each) => own(each.sdk));
    const said = inRange.find((each) => each.sdk.version === level.version) ?? inRange[0];
    const { sdk, symbol } = said ?? newest;

    let versions = versionsOf(documented, reached);
    let lower_bound = false;
    // Not for a removed one: what holds it was there on every line since, which would take its own removal back.
    const borrowed = removals.length === 0 && versions.added.length === 0 && documented.every((each) => each.symbol.added.length === 0);
    for (const holder of borrowed ? holdersOfKey(key) : []) {
      const around = versionsOf(rowsOf(holder).documented, reached);
      if (around.added.length === 0) continue;
      versions = around;
      lower_bound = true;
      break;
    }
    if (removals.length > 0) {
      const added = versions.added.length === 0 ? [SINCE_EVER] : versions.added;
      versions = { added, removed: [...new Set([...versions.removed, ...removedBy(removals)])] };
    }
    return {
      ...versions,
      stability: level.stability,
      stability_from: level.from,
      note: said === undefined ? null : symbol.note,
      replacement: said === undefined ? null : symbol.replacement,
      version: sdk.version,
      source: symbol.sourceUrl,
      read_at: sdk.readAt,
      lower_bound,
      ...(said === undefined ? { undescribed: true } : {}),
      ...(later.length === 0 ? {} : { later }),
    };
  }

  return {
    ready,
    needed,
    reached: releasedOf(catalog, reached),
    api: (key) => kept(apis, key, () => read(key)),
    // Without `node:`, a name is Node's only if this Node resolves it to itself: `sqlite` alone is an npm package.
    isNodeModule: (specifier) =>
      specifier.startsWith('node:') ? isModule(specifier.slice('node:'.length)) : isBuiltin(specifier) && isModule(specifier),
    isGlobal: (name) => kept(globals, name, () => headed(`global#${name}`)),
    builtinSince,
  };
}

/** How many ranges have their facts kept: one host serves several repositories and worktrees. */
const KEPT_RANGES = 32;

/** What changes when the Node data in the catalog does. */
const stampOf = (catalog: NodeCatalog): string =>
  JSON.stringify([...catalog.sdks('node'), ...catalog.sdks('node-releases')].map((sdk) => [sdk.id, sdk.contentSha256, sdk.readAt]));

/** The facts for each range, kept until the catalog changes, so that one name is read from the database once. */
export function keptFacts(): (catalog: NodeCatalog, engines: string | null) => FactsPort {
  const ranges = new Map<string | null, FactsPort>();
  let held: { readonly catalog: NodeCatalog; readonly stamp: string } | undefined;
  return (catalog, engines) => {
    const stamp = stampOf(catalog);
    if (held?.catalog !== catalog || held.stamp !== stamp) {
      ranges.clear();
      held = { catalog, stamp };
    }
    let facts = ranges.get(engines);
    if (facts === undefined) {
      if (ranges.size >= KEPT_RANGES) ranges.clear();
      facts = factsFrom(catalog, engines);
      ranges.set(engines, facts);
    }
    return facts;
  };
}

/**
 * The range of Node versions the confirmed profile promises: the declared `engines.node`, at or above the floor. Without a
 * confirmed profile there is none.
 */
function enginesOf(reading: ProfileReading): string | null {
  if (reading.status === 'unconfirmed') return null;
  const raw = reading.profile.evidence.find((each) => each.field === 'node_floor' && each.key === 'engines.node')?.raw;
  return effectiveRange({ declared: typeof raw === 'string' ? raw : null, floor: reading.profile['deployment-targets'].node });
}

/**
 * What the event says it does to files: its `changes`, or else the whole file a `write` proposes. An `edit` without
 * changes proposes at most pieces of a file, which are no file to judge.
 */
function describedBy({ action, changes, paths, proposed_content: content }: TellEvent): NonNullable<TellEvent['changes']> {
  if (changes !== undefined) return changes;
  const [file, ...more] = paths ?? [];
  if (action !== 'write' || content === undefined || file === undefined || more.length > 0) return [];
  return [{ path: file, operation: 'write', content }];
}

/** How many links are followed to a file that is not there. */
const LINKS_MAX = 8;

/** Where a path lands: through links, and in the case it has on disk, for as much of it as exists. */
export function landsOn(file: string, links = 0): string {
  try {
    return fs.realpathSync.native(file);
  } catch {
    // Not there: the folder it is in says where it would be.
  }
  const folder = path.dirname(file);
  if (folder === file) return file;
  try {
    // A link to a file that is not there yet: a write goes where it points.
    if (links < LINKS_MAX) return landsOn(path.resolve(landsOn(folder, links + 1), fs.readlinkSync(file)), links + 1);
  } catch {
    // No link.
  }
  return path.join(landsOn(folder, links), path.basename(file));
}

/** `file` as named from `root`, or undefined when it is not below it. */
function below(root: string, file: string): string | undefined {
  const named = path.relative(root, file).split(path.sep).join('/');
  return named === '' || named === '..' || named.startsWith('../') || path.isAbsolute(named) ? undefined : named;
}

/** The places `atlas/protected-files` protects, as the worktree at `root` names them. */
function placesOf(root: string, sharedDir: string | undefined): ProtectedPlaces {
  const places = { profilePath: PROFILE_CONCEPT_PATH };
  if (sharedDir === undefined) return places;
  const shared = landsOn(sharedDir);
  // A session inside the shared folder works in the business's own repository already.
  if (root === shared || below(shared, root) !== undefined) return places;
  return { ...places, sharedDir: below(root, shared) ?? shared };
}

interface EventChanges {
  readonly changes: readonly FileChange[];
  /** The code files that were not judged because they are too large to read. */
  readonly tooLarge: readonly string[];
  /** The code files whose change can not be worked out, so that nothing of it is judged. */
  readonly unworked: readonly string[];
  /** What only the protected files are about: files outside the worktree, and changes whose result is not known. */
  readonly also: readonly FileChange[];
}

/**
 * Each file the event touches, as it stands and as the event would leave it. A path outside the worktree is neither read
 * nor judged. A write or an edit through a link inside the worktree is judged on the file it points at. A change that
 * does not fit its file, or a file that can not be read, is left out and its code file named in `unworked`. An edit or a
 * write that is told by its paths alone is one of these. All are still named in `also`, since a protected file is
 * protected by its place alone.
 */
async function changesOf(repo: Resolved, event: TellEvent): Promise<EventChanges> {
  const reader = projectFs(repo);
  const files = new Map<string, FileChange>();
  const tooLarge = new Set<string>();
  const unworked = new Set<string>();
  const also: FileChange[] = [];
  const root = landsOn(repo.worktree);
  const absolute = (named: string): string => path.resolve(repo.worktree, ...fromRoot(repo, event.session.worktree, [named]));

  /** A path of the event, from the worktree root. Undefined: it is not in the worktree, by name or through a link. */
  const within = (named: string): string | undefined => {
    const [file] = fromRoot(repo, event.session.worktree, [named]);
    if (file === undefined || file === '') return undefined;
    if (file !== '..' && !file.startsWith('../') && !path.isAbsolute(file)) return file;
    return below(root, landsOn(absolute(named)));
  };

  /** `change` with where its path lands, when that is not the path it names. */
  const landed = (change: FileChange): FileChange => {
    const real = landsOn(path.join(repo.worktree, change.path));
    const reaches = below(root, real) ?? real;
    return reaches === change.path ? change : { ...change, reaches };
  };

  /** The file as it stands. Undefined: it can not be read, so no change of it can be judged. */
  async function standing(file: string): Promise<FileChange | undefined> {
    const current = await reader.readText(file);
    if (current.kind === 'ok') return { path: file, before: current.text, after: current.text };
    if (current.kind === 'missing') return { path: file, before: null, after: null };
    if (current.kind === 'too_large' && isCodeFile(file)) tooLarge.add(file);
    return undefined;
  }

  /** The files of a change that was not worked out; a removed file adds no use, so it is not one of them. */
  const leftOut = (...named: readonly FileChange[]): void => {
    for (const { path: file, reaches } of named) {
      if (isCodeFile(file) || (reaches !== undefined && isCodeFile(reaches))) unworked.add(file);
      also.push({ path: file, before: '', after: null, ...(reaches === undefined ? {} : { reaches }) });
    }
  };
  const outside = (named: string): FileChange => ({ path: landsOn(absolute(named)), before: null, after: '' });

  const described = describedBy(event);
  if (described.length === 0 && (event.action === 'edit' || event.action === 'write')) {
    for (const named of event.paths ?? []) {
      const file = within(named);
      if (file === undefined) also.push(outside(named));
      else leftOut(landed({ path: file, before: '', after: null }));
    }
  }

  for (const change of described) {
    let file = within(change.path);
    const to = change.to === undefined ? undefined : within(change.to);
    if (file === undefined || (change.to !== undefined && to === undefined)) {
      for (const named of [change.path, ...(change.to === undefined ? [] : [change.to])]) {
        if (within(named) === undefined) also.push(outside(named));
      }
      continue;
    }
    let held = files.get(file) ?? (await standing(file));
    // A tool that writes through a link changes the file it points at. A removal or a move takes the link itself.
    if (held === undefined && (change.operation === 'write' || change.operation === 'edit')) {
      const reaches = below(root, landsOn(path.join(repo.worktree, file)));
      if (reaches !== undefined && reaches !== file) {
        also.push({ path: file, before: '', after: null, reaches });
        file = reaches;
        held = files.get(file) ?? (await standing(file));
      }
    }
    if (held === undefined) {
      if (change.operation === 'delete' || tooLarge.has(file)) also.push(landed({ path: file, before: '', after: null }));
      else leftOut(landed({ path: file, before: '', after: null }));
      continue;
    }
    const applied = applyChange(held.after, { ...change, path: file, ...(to === undefined ? {} : { to }) });
    if (!applied.ok) {
      files.delete(file);
      if (change.operation === 'delete') also.push(landed({ path: file, before: held.before, after: null }));
      else leftOut(...[file, ...(to === undefined ? [] : [to])].map((each) => landed({ path: each, before: '', after: null })));
      continue;
    }
    if (applied.moved_from === undefined) {
      files.set(applied.path, { path: applied.path, before: held.before, after: applied.after });
      continue;
    }
    // A moved file is gone from its old path. The judge counts over the whole call, so what it held is counted there and a
    // move adds no use (D-02).
    const there = files.get(applied.path) ?? (await standing(applied.path));
    files.set(file, { path: file, before: held.before, after: null });
    files.set(applied.path, { path: applied.path, before: there?.before ?? null, after: applied.after });
  }
  return { changes: [...files.values()].map(landed), tooLarge: [...tooLarge], unworked: [...unworked], also };
}

/** Where `file` of the worktree lands, when a link leads it elsewhere within the worktree, and `file` otherwise. */
export const landingOf = (repo: Pick<Resolved, 'worktree'>, file: string): string =>
  below(landsOn(repo.worktree), landsOn(path.join(repo.worktree, file))) ?? file;

/** What is said of code files that were not read: the built-in rules, and the hand-written ones about either name of them. */
function unreadOf(repo: Resolved, files: readonly string[], rules: RuleSet, reason: UncheckedReason = 'file_too_large'): Judged['unchecked'] {
  if (files.length === 0) return [];
  const about = files.flatMap((named) => [...new Set([named, landingOf(repo, named)])]).flatMap((file) => {
    const { rules: blocking, guidance } = applicableRules(rules, { path: file, platform: PROJECT_PLATFORM });
    return [...blocking, ...guidance].filter(({ concept }) => concept.check !== null);
  });
  const ids = [...new Set(about.map(({ scope, id }) => `${scope === 'shared' ? 'shared' : 'repo'}/${id}`))].sort();
  return [...TOO_LARGE.map(({ rule_id }) => ({ rule_id, reason })), ...ids.map((rule_id) => ({ rule_id, reason }))];
}

/**
 * Whether a rule that is listed with `reason` decides `key` all the same. A mark of the installed declarations is asked
 * only of a key that Node's data does not document, so without the marks every documented key is decided.
 */
function decidedWithout(reason: Judged['unchecked'][number]['reason'], key: string, facts: FactsPort | undefined): boolean {
  if (reason !== 'typescript_facts_missing') return false;
  try {
    return (facts?.api(key) ?? null) !== null;
  } catch {
    // The catalog can not be read any more: nothing is decided.
    return false;
  }
}

const GIVEN_UP = Symbol('given up');

interface Running {
  readonly judged: Promise<HostJudged | undefined>;
  /** Settles when the judgement has run too long to wait for. */
  readonly givenUp: Promise<typeof GIVEN_UP>;
}

/** One running judgement per key. It is forgotten when it ends, well or not, and after `SHARED_JUDGEMENT_MS` at the latest. */
function shareRunning(clock: Pick<Clock, 'after'>) {
  const running = new Map<string, Running>();

  function start(key: string, work: () => Promise<HostJudged | undefined>): Promise<HostJudged | undefined> {
    const judged = work();
    let giveUp!: () => void;
    const givenUp = new Promise<typeof GIVEN_UP>((resolve) => {
      giveUp = () => resolve(GIVEN_UP);
    });
    const entry: Running = { judged, givenUp };
    const forget = (): void => {
      if (running.get(key) === entry) running.delete(key);
    };
    const cancel = clock.after(SHARED_JUDGEMENT_MS, () => {
      forget();
      giveUp();
    });
    running.set(key, entry);
    const ended = (): void => {
      cancel();
      forget();
    };
    void judged.then(ended, ended);
    return judged;
  }

  return async (key: string, work: () => Promise<HostJudged | undefined>): Promise<HostJudged | undefined> => {
    const known = running.get(key);
    if (known === undefined) return start(key, work);
    const outcome = await Promise.race([known.judged, known.givenUp]);
    return outcome === GIVEN_UP ? start(key, work) : outcome;
  };
}

export function composeRulebook(options: ComposeRulebookOptions): HostRulebook {
  const clock = options.clock ?? systemClock;
  const shared = shareRunning(clock);
  /** How often the grammar engine threw in one judgement, apart from those that run beside it. */
  const faultsOf = new AsyncLocalStorage<{ count: number }>();
  let opening: Promise<Catalog> | undefined;
  /** Which file the open catalog is. */
  let opened: string | undefined;
  /** Catalogs of files that were replaced. A running judgement may still read one, so they are closed with the rest. */
  const replaced: Catalog[] = [];
  let analyser: UseAnalyser | undefined;
  let closed = false;

  const fileNow = (): string | undefined => {
    const stat = fs.statSync(options.catalogFile, { throwIfNoEntry: false });
    return stat === undefined ? undefined : `${String(stat.dev)}:${String(stat.ino)}`;
  };

  /**
   * The catalog, opened by the first edit. A failed open is tried again by the next one, and a file that was replaced, as
   * a refresh does with a damaged catalog, is opened anew.
   */
  async function catalogNow(): Promise<Catalog | undefined> {
    if (closed) return undefined;
    const held = opening;
    const now = opened === undefined ? undefined : fileNow();
    if (held !== undefined && now !== undefined && now !== opened) {
      opening = undefined;
      opened = undefined;
      void held.then((catalog) => replaced.push(catalog)).catch(() => undefined);
    }
    const wanted = (opening ??= openCatalog({ file: options.catalogFile }));
    try {
      const catalog = await wanted;
      if (opening === wanted) opened ??= fileNow();
      return catalog;
    } catch {
      // A later call may have started an open of its own meanwhile, which stays.
      if (opening === wanted) opening = undefined;
      return undefined;
    }
  }

  async function counted<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      const own = faultsOf.getStore();
      if (own !== undefined) own.count += 1;
      throw error;
    }
  }

  /** The engine, counting what it throws: the analyser answers `parse_failed` for that too, which the text did not cause. */
  const engine: GrammarEngine = {
    async load(input) {
      const grammar = await counted(() => options.engine.load(input));
      return {
        name: grammar.name,
        abi: grammar.abi,
        run: (source) => counted(() => grammar.run(source)),
        dispose: () => grammar.dispose(),
      };
    },
    dispose: () => options.engine.dispose(),
  };

  function analyserNow(): UseAnalyser {
    if (analyser !== undefined) return analyser;
    const none = path.join(options.roots.userDir, NO_REPOSITORY);
    const { modules } = resolveModules({ repoRoot: none, userDir: none, builtinDir: options.roots.builtinDir, npmRoots: [] });
    const moduleDirs = modules.filter((each) => each.source === 'builtin').map((each) => each.dir);
    analyser = createUseAnalyser({ engine, moduleDirs });
    return analyser;
  }

  const factsFor = keptFacts();
  /** The rules of each look, with the value that stands for them in the key of an answer. */
  const looked = new WeakMap<object, Promise<{ readonly rules: RuleSet; readonly digest: string }>>();
  /** The answers of `findingsOf`. */
  const answers = createKeptAnswers<KeptAnswer>(options.keptAnswers);
  const serials = new WeakMap<FactsPort, number>();
  let serial = 0;

  /**
   * One value that stands for the facts of this range and these SDKs: which of the kept Node facts they are, which are
   * built anew when the catalog's Node data changes, and what the installed types are read from. Undefined: the catalog
   * can not be read.
   */
  function factsStamp(catalog: Catalog, engines: string | null, sdks: readonly string[]): string | undefined {
    try {
      const node = factsFor(catalog, engines);
      let number = serials.get(node);
      if (number === undefined) serials.set(node, (number = serial += 1));
      const installed = sdks.flatMap((id) => catalog.sdks(id.slice(0, id.indexOf(':'))).filter((sdk) => sdk.id === id));
      return JSON.stringify([number, installed.map((sdk) => [sdk.id, sdk.contentSha256, sdk.readAt])]);
    } catch {
      return undefined;
    }
  }

  /** The facts for this range and these SDKs, or undefined when the catalog can not be read. */
  function factsNow(catalog: Catalog | undefined, engines: string | null, sdks: readonly string[]): FactsPort | undefined {
    try {
      return catalog === undefined ? undefined : withTypeFacts(factsFor(catalog, engines), catalog, sdks);
    } catch {
      return undefined;
    }
  }

  /** What the repository and the shared folder add to the built-in rules. A set that can not be had is not an empty one. */
  async function ruleSetOf(repo: Resolved, sets: Pick<RuleSets, 'forRepository'> | undefined = options.ruleSets): Promise<RuleSet> {
    if (sets === undefined) return emptyRuleSet();
    try {
      return (await sets.forRepository(repo)).set;
    } catch {
      return { ...emptyRuleSet(), unreadable: 1 };
    }
  }

  /**
   * The judgement of `changes`; `tooLarge` are the code files the event touches that were not read. `agent` and `unworked`
   * are given for the changes of an agent's event alone, `extras` for the check of a diff alone.
   */
  async function judgeChanges(
    repo: Resolved,
    changes: readonly FileChange[],
    profile: ProfileReading,
    lane: JudgeInput['lane'],
    tooLarge: readonly string[] = [],
    { agent, unworked = [], extras }: { readonly agent?: JudgeInput['agent']; readonly unworked?: readonly string[]; readonly extras?: DiffExtras | undefined } = {},
  ): Promise<DiffJudged> {
    const rules = await ruleSetOf(repo, extras?.ruleSets);
    const unread = [...unreadOf(repo, tooLarge, rules), ...unreadOf(repo, [...unworked, ...(extras?.unparsed ?? [])], rules, 'parse_failed')];
    if (changes.length === 0 && (agent?.also ?? []).length === 0) return { breaks: [], advice: [], unchecked: unread, checked: [] };
    const engines = enginesOf(profile);
    const input = { lane, enforcing: !profile.advising_only, changes, platform: PROJECT_PLATFORM, engines, rules, today: todayBy(clock), ...(agent === undefined ? {} : { agent }) };
    const faults = { count: 0 };
    const facts = factsNow(await catalogNow(), engines, options.typesOf?.(repo) ?? []);
    const lint = extras?.lint === undefined ? {} : { lint: extras.lint };
    const { breaks, advice, unchecked, checked, review } = await faultsOf.run(faults, () =>
      judge(input, { facts, analyser: analyserNow(), ...lint }),
    );
    if (extras?.ruleSets === undefined) {
      options.ruleSets?.reviewed(
        repo,
        review.map(({ exception }) => exception),
      );
    }
    const unsaid = unread.filter((each) => !unchecked.some((said) => said.rule_id === each.rule_id && said.reason === each.reason));
    const advised = advice.map(told);
    const older = extras === undefined ? {} : { older: advised.filter((_, at) => advice[at]?.already_there === true) };
    // Where the committed profile could not be read, it may be in force: what only advised here was not decided.
    const unsure = profile.status === 'unconfirmed' && profile.committed_unread === true;
    const undecided = unsure ? checked.map((id) => ({ rule_id: id, reason: 'rule_unreadable' as const })) : [];
    const all = [...unchecked, ...unsaid, ...undecided.filter((each) => !unchecked.some((said) => said.rule_id === each.rule_id && said.reason === each.reason))];
    const judged = { breaks: breaks.map(told), advice: advised, unchecked: all, checked: unsure ? [] : checked, ...older };
    return faults.count === 0 ? judged : { ...judged, failed: true };
  }

  /** The rules of `repo` for `look`: a look reads them once, however many files it asks about. */
  function rulesOfLook(repo: Resolved, look: object | undefined): Promise<{ readonly rules: RuleSet; readonly digest: string }> {
    let read = look === undefined ? undefined : looked.get(look);
    if (read === undefined) {
      read = ruleSetOf(repo).then((rules) => ({ rules, digest: digestOf(JSON.stringify(rules)) }));
      if (look !== undefined) looked.set(look, read);
    }
    return read;
  }

  async function findingsOf(repo: Resolved, file: string | null, content: string | null, profile: ProfileReading, look?: object): Promise<FileFindings> {
    if (closed) return { findings: null, unchecked: [] };
    const { rules, digest } = await rulesOfLook(repo, look);
    // Nothing was read: the rules name themselves, those about the file, or without one every rule that reads a file.
    if (file === null || content === null) {
      const about = rules.rules.filter(({ concept }) => concept.check !== null).map(({ scope, id }) => `${scope === 'shared' ? 'shared' : 'repo'}/${id}`);
      const every = [...new Set([...TOO_LARGE.map(({ rule_id }) => rule_id), PROTECTED_RULE_ID, ...about.sort()])];
      const unchecked =
        file === null ? every.map((rule_id) => ({ rule_id, reason: 'file_too_large' as const })) : unreadOf(repo, [file], rules);
      return { findings: null, unchecked };
    }
    const engines = enginesOf(profile);
    const catalog = await catalogNow();
    const sdks = options.typesOf?.(repo) ?? [];
    const facts = factsNow(catalog, engines, sdks);
    // A folder rule or an exception may be about where the file lands, as it is for an edit.
    const root = landsOn(repo.worktree);
    const lands = below(root, landsOn(path.join(repo.worktree, file))) ?? file;
    const today = todayBy(clock);
    const decides: FileFindings['decides'] = (rule, key, missing) =>
      missing.every((each) => each.rule_id !== rule || decidedWithout(each.reason, key, facts));
    const answered = ({ found, unchecked, loaded }: KeptAnswer): FileFindings => ({
      findings: found.flatMap(({ use, times }) => Array.from({ length: times }, () => use)),
      unchecked,
      decides,
      ...(loaded === undefined ? {} : { loaded }),
    });

    // Everything the judge is given below, with one value for the rules and one for the facts.
    const stamp = catalog === undefined || facts === undefined ? undefined : factsStamp(catalog, engines, sdks);
    const key = stamp === undefined ? undefined : JSON.stringify([file, lands, digestOf(content), engines, today, stamp, digest]);
    const held = key === undefined ? undefined : answers.get(key);
    if (held !== undefined) return answered(held);

    const changes = [{ path: file, before: null, after: content, ...(lands === file ? {} : { reaches: lands }) }];
    const input = { lane: 'fast', enforcing: true, changes, platform: PROJECT_PLATFORM, engines, rules, today } as const;
    const faults = { count: 0 };
    const { breaks, advice, unchecked } = await faultsOf.run(faults, () => judge(input, { facts, analyser: analyserNow() }));
    // The judge names a rule and key once for a file, with how often it is used there.
    const usedIn = (finding: Finding, mark: Pick<FoundUse, 'advice_only'> = {}) => ({ use: { ...told(finding), ...mark }, times: finding.uses ?? 1 });
    // A use that only advises is counted too, so that a command that adds one is told of it once and it is not new later:
    // of an advising or lowered rule, and in a file that may be meant for a browser (D-54). The judge counts the uses of
    // these, and of nothing that only advises since its text does not parse.
    const advised = advice.filter((finding) => finding.uses !== undefined);
    // Where the rules of the repository or the shared folder are listed as a whole, those that did load still tell.
    const loaded = unchecked.some(({ rule_id }) => rule_id === 'repo' || rule_id === 'shared')
      ? { loaded: rules.rules.map(({ scope, id }) => `${scope === 'shared' ? 'shared' : 'repo'}/${id}`) }
      : {};
    const answer: KeptAnswer = {
      found: [...breaks.map((each) => usedIn(each)), ...advised.map((each) => usedIn(each, { advice_only: true }))],
      unchecked,
      ...loaded,
    };
    // A judgement that failed, or that had no facts, says nothing about the next one.
    if (key !== undefined && faults.count === 0 && !unchecked.some(({ reason }) => WITHOUT_FACTS.has(reason))) {
      answers.set(key, answer, { worktree: repo.worktree, file });
    }
    return answered(answer);
  }

  async function judgeOnce(repo: Resolved, event: TellEvent, profile: ProfileReading): Promise<HostJudged | undefined> {
    const { changes, tooLarge, unworked, also } = await changesOf(repo, event);
    const places = placesOf(landsOn(repo.worktree), options.ruleSets?.sharedDir);
    const more = also.filter((change) => protectedFindings([change], places).concerned);
    if (closed || (changes.length === 0 && tooLarge.length === 0 && unworked.length === 0 && more.length === 0)) return undefined;
    const judged = await judgeChanges(repo, changes, profile, 'fast', tooLarge, { agent: { ...places, also: more }, unworked });
    const breaks = judged.breaks.map((broken) => ({ ...broken, moment: 'before' as const }));
    return { ...judged, breaks, left: changes.map(({ path: file, after }) => ({ path: file, text: after })) };
  }

  async function judgeUnread(repo: Resolved, event: TellEvent, profile: ProfileReading): Promise<HostJudged> {
    const { changes, tooLarge, unworked, also } = await changesOf(repo, event);
    const guarded = protectedFindings([...changes, ...also], placesOf(landsOn(repo.worktree), options.ruleSets?.sharedDir));
    const found = guarded.findings.map(told).map((broken) => ({ ...broken, moment: 'before' as const }));
    const code = changes.filter((change) => change.after !== null && [change.path, change.reaches].some((name) => name !== undefined && isCodeFile(name)));
    const unchecked = unreadOf(repo, [...code.map((change) => change.path), ...tooLarge, ...unworked], await ruleSetOf(repo), 'sdk_facts_missing');
    return {
      breaks: profile.advising_only ? [] : found,
      advice: profile.advising_only ? found : [],
      unchecked: unchecked.filter(({ rule_id }) => rule_id !== PROTECTED_RULE_ID),
      checked: guarded.concerned ? [PROTECTED_RULE_ID] : [],
      failed: true,
    };
  }

  return {
    judgeUnread,
    judgeEvent: (repo, event, profile) =>
      shared(JSON.stringify(eventKey(event, repo.worktree)), () => judgeOnce(repo, event, profile)),
    judgeChanges: (repo, changes, profile, lane, extras) => judgeChanges(repo, changes, profile, lane, extras?.tooLarge, { extras }),
    findingsOf,
    keepAnswersFor: (repo, files, changed) => answers.expect(repo.worktree, files, changed),

    async close() {
      closed = true;
      answers.clear();
      const catalog = await opening?.catch(() => undefined);
      opening = undefined;
      catalog?.close();
      for (const each of replaced.splice(0)) each.close();
      await analyser?.dispose();
      analyser = undefined;
    },
  };
}
