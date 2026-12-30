/**
 * The words of the Code Map (ADR 34, proposed): what a caller names, what a back-end reads and what an answer holds.
 * Each result is in Atlas's own symbol identity and repository-relative paths; no id of a back-end leaves it.
 */
import type { ComputedLoad, Confidence, DegradedCode, ExportSite, ImportSite, RefKind, RefSite, Span, SymbolIdentity, Watermark } from '../facts/index.ts';
import type { LookupResult, SymbolFacts } from '../sdk/index.ts';

export type BackEndId = 'alpha' | 'codegraph';

/** The kinds of question a back-end can be asked. `touch` is the question `impact`. */
export const QUESTION_KINDS = [
  'definitions',
  'references',
  'callers',
  'callees',
  'hierarchy',
  'imports',
  'impact',
  'routes',
  'cycles',
  'dead_code',
] as const;

export type QuestionKind = (typeof QUESTION_KINDS)[number];

/** What a caller names: a symbol (with `path`, only its definitions in that file), or a file (with `line`, what is there). */
export type TargetRef =
  | { readonly symbol: string; readonly path?: string }
  | { readonly path: string; readonly line?: number };

/** What a ref turned out to name. */
export interface Target {
  /** Null: the target is a file. */
  readonly identity: SymbolIdentity | null;
  /** The qualified name of a symbol, or the path of a file. */
  readonly name: string;
  /** The kind of the symbol, or `file`. */
  readonly kind: string;
  readonly path: string;
  /** Where the symbol is defined; absent for a file. */
  readonly span?: Span;
  readonly confidence: Confidence;
  /** What `explain` resolves; absent for a file. */
  readonly handle?: string;
}

/** How a use reaches what it uses. */
export type UseVia = 'import' | 'call' | 'reference' | 'extends' | 'implements' | 'overrides';

export type MapTier = 'grammar' | 'precise';

/** One symbol or file that uses a target, directly (`hop` 1) or through others. */
export interface MapUse {
  /** Null: the use is a file. */
  readonly identity: SymbolIdentity | null;
  readonly name: string;
  readonly kind: string;
  readonly path: string;
  /** The definition of the symbol that uses; for a file, the import statement or the place of the reference. */
  readonly span: Span;
  readonly hop: number;
  readonly via: UseVia;
  readonly tier: MapTier;
  /** INFERRED as soon as one step from the target to here is. */
  readonly confidence: Confidence;
  readonly handle: string;
  /** True when the file of the use was read from content that is not written yet. */
  readonly pending?: true;
}

/** One part of an answer, with who answered it. */
export interface Section<T> {
  readonly items: readonly T[];
  /** Null: no back-end answered. */
  readonly back_end: BackEndId | null;
  readonly tier: MapTier;
  /** The number of items that the back-end found, also when the answer shows fewer. */
  readonly total: number;
}

/** A use as the row of its file holds it. */
export interface UsePlace extends MapUse {
  /** True when the use stands in the file of a target that it uses. */
  readonly inside?: true;
}

/** One file that uses the targets, directly or through others. */
export interface FileUse {
  readonly path: string;
  /** The smallest number of hops at which the file uses a target. */
  readonly hop: number;
  /** The number of its uses at that hop. */
  readonly uses: number;
  /** The targets that those uses reach, by path and place. */
  readonly of: readonly Target[];
  /** Those uses, by line. */
  readonly places: readonly UsePlace[];
  /** True when the file was read from content that is not written yet. */
  readonly pending?: true;
}

/** One test file that a change may break. */
export interface TestFile {
  readonly path: string;
  /** As in {@link FileUse}; absent where no walk reaches the file. */
  readonly hop?: number;
  readonly uses: number;
  /** The targets that the file uses or names. */
  readonly of: readonly Target[];
  readonly places: readonly UsePlace[];
  /** True when the file is here only because its text holds the name of a target's file. */
  readonly namedInText?: true;
  /** With `namedInText`: the lines that hold it, counted from 1. */
  readonly lines?: readonly number[];
  /** As in {@link FileUse}. */
  readonly pending?: true;
}

/** The affected tests, with the fixed words that say what the list may miss. */
export interface TestSection extends Section<TestFile> {
  readonly note: string;
}

/** One folder that a change reaches. */
export interface Subsystem {
  /** The folder, or `.` for the root. */
  readonly path: string;
  /** The number of affected files in it. */
  readonly files: number;
  /** The smallest hop of those files; absent where no walk reaches one of them. */
  readonly hop?: number;
  /** `package`: a `package.json` is in the folder. `path`: the folder is the first two folders of the files' paths. */
  readonly by: 'package' | 'path';
}

/** An affected file, as far as its subsystem needs it. */
export type AffectedFile = Pick<TestFile, 'path' | 'hop'>;

/** The imports and reference sites of one file, which its SDK uses are read from. */
export interface SourceUses {
  readonly path: string;
  readonly imports: readonly ImportSite[];
  readonly refSites: readonly RefSite[];
  /** The names that the file exports. */
  readonly exports?: readonly ExportSite[];
}

/** A place where a file uses a symbol of an SDK: the import, or the member that is read. */
export interface SdkPlace {
  readonly path: string;
  readonly span: Span;
  readonly confidence: Confidence;
}

/** What one SDK says of a symbol; `facts` is null where that SDK does not list it. */
export interface SdkFact {
  readonly sdk: string;
  readonly facts: SymbolFacts | null;
}

/** One symbol of a built-in module or a package that the files use (./sdk-uses.ts). */
export interface SdkUse {
  /** The catalog's key, such as `node:fs#readFileSync`. */
  readonly symbol: string;
  /** The number of places in the files that were read. */
  readonly uses: number;
  /** At most 10 of those places, in the order in which the files were read. */
  readonly places: readonly SdkPlace[];
  /** What the SDKs of the project say; null where none lists the symbol or none was there to ask. */
  readonly facts: readonly SdkFact[] | null;
}

/** The SDKs of the project and the catalog's one lookup over them, as the caller hands them in. */
export interface SdkDeps {
  /** The SDK ids to report from, such as `node:24.16.0`. */
  ids(): readonly string[];
  lookup(sdk: string, symbol: string): LookupResult;
}

/** What an answer lacks. The words of each code are in ./messages.ts. */
export type GapCode =
  | 'not_found'
  | 'ambiguous'
  | 'capped'
  | 'depth_zero'
  | 'depth_reduced'
  | 'no_target'
  | 'not_routed'
  | 'back_end_failed'
  | 'back_end_unavailable'
  | 'sdk_facts_missing'
  // A back-end that answered has not read the files as they are. The same word as the degraded code of an answer.
  | 'stale'
  // The gaps of a question by kind (./ask.ts).
  | 'needs_symbol'
  | 'precise_tier_missing'
  | 'bad_cursor'
  | 'list_changed'
  | 'local_calls_missing'
  // The gaps of a question about content that is not written yet.
  | 'pending_answered_by_alpha'
  | 'pending_not_read';

/** The files of one question that were given as they will be. Only paths stand here: the content stays in the read. */
export interface PendingPaths {
  /** Answered from the given content: new content, or a file that goes away. */
  readonly read: readonly string[];
  /** Given, and not used: the answer has these files from the disk. */
  readonly notRead: readonly string[];
}

export interface Gap {
  readonly code: GapCode;
  /** The name, path or part that the gap is about; empty when it is about the whole question. */
  readonly about: string;
}

/** Why a list of users may be incomplete. The words of each are in ./messages.ts. */
export type IncompleteReason =
  | 'name_found_in_text'
  | 'computed_path'
  | 'name_too_short'
  | 'names_not_searched'
  | 'more_names'
  | 'list_capped'
  | 'search_cut'
  | 'files_changed'
  | 'snapshot_moved';

/** A file that a list does not hold and that a person or an agent has to examine. It is a place, not a user. */
export interface CheckPlace {
  readonly path: string;
  /**
   * The lines, counted from 1, that hold a searched name, or load a module from a computed path that could name a file of
   * the targets.
   */
  readonly lines: readonly number[];
  /** True when the searched names stand only in comments and strings of the file. */
  readonly inTextOnly?: true;
}

/** What a list of users may miss (./complete.ts). */
export interface Completeness {
  /** True when nothing is known to be missing. */
  readonly complete: boolean;
  readonly why: readonly IncompleteReason[];
  /** At most 20 files, by path. */
  readonly check: readonly CheckPlace[];
  /** The number of files to examine, also those that `check` does not name. */
  readonly total: number;
  /**
   * The number of files, not among those of `total`, that load a module from a computed path with no known end. Such a
   * load could take any file.
   */
  readonly computed: number;
  /** Every searched file that is another one than in the snapshot, by path. */
  readonly changed: readonly string[];
  /** That of the snapshot that the list was compared with; absent when there was none. */
  readonly watermark?: Watermark;
  /** True when `check` does not name every place: the search was cut, or there are more than 20 files. */
  readonly cut: boolean;
}

export interface TouchAnswer {
  /** What the lists of users may miss; absent where no users were asked for. */
  readonly complete?: Completeness;
  /** By path, then place. */
  readonly targets: readonly Target[];
  /** The files that use a target directly. In the order of `orderFiles` (./touch.ts), as `distant` is. */
  readonly users: Section<FileUse>;
  /** The test files among those that use a target, and those that name its file. */
  readonly tests: TestSection;
  /** The files that use a target only through other files. */
  readonly distant: Section<FileUse>;
  /** Where the files of `users`, `tests` and `distant` are, those that are not shown too (./subsystems.ts). */
  readonly subsystems: Section<Subsystem>;
  /** What the targets' files and then the files of `users` use of built-in modules and packages. */
  readonly sdk: Section<SdkUse>;
  readonly gaps: readonly Gap[];
  readonly degraded: readonly DegradedCode[];
  /** Absent when nothing was read. */
  readonly watermark?: Watermark;
  /** The paths that were answered from content that is not written; absent where the question gave none. */
  readonly pending?: readonly string[];
}

/** What each read of a back-end says beside its items. */
export interface BackEndRead {
  readonly watermark: Watermark;
  readonly degraded: readonly DegradedCode[];
}

export interface Resolution extends BackEndRead {
  readonly targets: readonly Target[];
  /** True when more definitions have the name than are given. */
  readonly capped: boolean;
}

export interface SourceRead extends BackEndRead {
  /** Null where the index has no such file. */
  readonly source: SourceUses | null;
}

export interface Dependents extends BackEndRead {
  readonly uses: readonly MapUse[];
  /** True when uses were left out. */
  readonly capped: boolean;
}

export interface DependentsOptions {
  readonly worktree: string;
  /** The number of hops; 0 asks for none. */
  readonly depth: number;
  /** The most uses of one hop. */
  readonly cap: number;
  readonly signal?: AbortSignal | undefined;
}

export type BackEndState = 'ready' | 'not_installed' | 'starting' | 'behind' | 'failed' | 'off';

/** Whether a back-end has read the files as they are now. `none` when it has read nothing of the worktree. */
export type SyncState = 'current' | 'behind' | 'none';

export interface BackEndStatus {
  readonly id: BackEndId;
  readonly state: BackEndState;
  readonly version?: string;
  readonly tiers?: readonly string[];
  readonly synced?: SyncState;
  /** How far it has read, as the number that its answers give as their watermark. */
  readonly watermark?: number;
  /** The paths it knows that it has not read. For the gap of an answer; `status` shows none of them. */
  readonly unread?: readonly string[];
  /** It can be behind by more paths than `unread` names: a change could have been missed. */
  readonly unsure?: boolean;
  /** The state is what it was at the last request of a worktree that does not wake for this question. */
  readonly asOf?: 'last_request';
}

/** One question by kind other than `impact`, about one target. The Code Map orders the items and cuts them into pages. */
export interface BackEndQuestion {
  readonly worktree: string;
  readonly kind: Exclude<QuestionKind, 'impact'>;
  readonly target: TargetRef;
  readonly signal?: AbortSignal | undefined;
}

/**
 * One item of an answer by kind: a definition, a place that refers to a target, a function that calls or is called, a
 * type above or below in a hierarchy, or an import. Its names and paths are text of the repository.
 */
export interface MapItem {
  /**
   * The qualified name of a symbol, or the path of a file; in `references` and `callers` the one that refers, in
   * `imports` the specifier as written.
   */
  readonly name: string;
  /** Of the symbol that `name` names; null for a file, an import and a name that no definition is known for. */
  readonly identity: SymbolIdentity | null;
  /** The kind of that symbol, or `file`, `import` or `unknown`. */
  readonly kind: string;
  /**
   * Where the item stands, with `span`: the definition in `definitions`, `callees` and `hierarchy`, and the place in the
   * text in `references`, `callers` and `imports`. A name without a known definition stands where it is written.
   */
  readonly path: string;
  readonly span: Span;
  readonly tier: MapTier;
  readonly confidence: Confidence;
  /** What `explain` resolves; absent where no fact of the index has a handle. */
  readonly handle?: string;
  /** `references` and `callers`: what the place does with the name. */
  readonly use?: RefKind;
  /** `hierarchy`, and a reference that the compiler says is one of these. */
  readonly relation?: 'extends' | 'implements' | 'overrides';
  /** `hierarchy`: above the target (what it extends, implements or overrides) or below it. */
  readonly direction?: 'supertype' | 'subtype';
  /** `callees`: the first place where the asked function calls it. */
  readonly at?: { readonly path: string; readonly span: Span };
  /** The number of definitions that the place could mean, where it is more than one. */
  readonly candidates?: number;
  /** `imports`: the path is computed when the program runs, so there is none. */
  readonly computed?: true;
}

/** What a back-end gives for one question by kind: every item it found, in any order. */
export interface BackEndList extends BackEndRead {
  /** What the ref named; for `definitions` only the file that a path names, since the items are the definitions. */
  readonly targets: readonly Target[];
  readonly items: readonly MapItem[];
  /** `imports`: who imports the file; `items` is what it imports. */
  readonly importers?: readonly MapItem[];
  /** True when items can be left out: a row cap, or the time of the question. */
  readonly capped: boolean;
  /** True when the compiler tier was needed and is not there. */
  readonly preciseMissing?: true;
}

/** The files of one worktree as the index held them at one time: each path with the hash of its content. */
export interface MapSnapshot {
  readonly watermark: Watermark;
  readonly files: ReadonlyMap<string, string>;
}

export interface SearchOptions {
  readonly snapshot: MapSnapshot;
  /** The most files that are read. */
  readonly files: number;
  /** The most bytes of text that are read. */
  readonly bytes: number;
  /** The files to search; without it, every file of the snapshot. */
  readonly paths?: readonly string[] | undefined;
  readonly signal?: AbortSignal | undefined;
}

/** The lines of one file, counted from 1, that hold one word. */
export interface TextHit {
  readonly path: string;
  readonly word: string;
  readonly lines: readonly number[];
}

export interface TextHits {
  /** By path. */
  readonly hits: readonly TextHit[];
  /** The searched files that are another one than in the snapshot, or are gone; they give no hit. */
  readonly changed: readonly string[];
  /** True when a cap or the signal stopped the search before every file was read. */
  readonly cut: boolean;
  /** That of the snapshot. */
  readonly watermark: Watermark;
}

/** A graph back-end (ADR 34 decision 4). It throws `NotInRepo` and `MapClosed`, and any other error is its failure. */
export interface BackEnd {
  readonly id: BackEndId;
  status(worktree: string): Promise<BackEndStatus>;
  resolve(worktree: string, ref: TargetRef): Promise<Resolution>;
  dependents(targets: readonly Target[], options: DependentsOptions): Promise<Dependents>;
  /** A back-end without it answers `touch` and `impact` only. */
  answer?(question: BackEndQuestion): Promise<BackEndList>;
  /** What a search reads. Only the alpha back-end has this and `searchText`; lists of the others are checked with it. */
  snapshot?(worktree: string): Promise<MapSnapshot>;
  /** Whole words in the files of one snapshot. */
  searchText?(worktree: string, words: readonly string[], options: SearchOptions): Promise<TextHits>;
  /** Those of `folders` that hold a `package.json`. Only the alpha back-end has this. */
  packageFolders?(worktree: string, folders: readonly string[]): Promise<readonly string[]>;
  /** The imports and reference sites of one indexed file. Only the alpha back-end has this. */
  sourceOf?(worktree: string, path: string): Promise<SourceRead>;
  /**
   * The loads of each file that loads a module from a computed path; undefined where one read can not give them. Only the
   * alpha back-end has this.
   */
  computedImports?(worktree: string): Promise<ReadonlyMap<string, readonly ComputedLoad[]> | undefined>;
  /** The source files that the worktree has now and that `snapshot` does not hold. Only the alpha back-end has this. */
  notIndexed?(worktree: string, snapshot: MapSnapshot, signal: AbortSignal): Promise<readonly string[]>;
}

/** The repository of the question has no index that the Code Map can read. */
export class NotInRepo extends Error {
  override readonly name = 'NotInRepo';
}

/** The Code Map, or what it reads from, was closed. */
export class MapClosed extends Error {
  override readonly name = 'MapClosed';
}
