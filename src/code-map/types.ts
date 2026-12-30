/**
 * The words of the Code Map (ADR 34, proposed): what a caller names, what a back-end reads and what an answer holds.
 * Each result is in Atlas's own symbol identity and repository-relative paths; no id of a back-end leaves it.
 */
import type { Confidence, DegradedCode, Span, SymbolIdentity, Watermark } from '../facts/index.ts';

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
  | 'back_end_unavailable';

export interface Gap {
  readonly code: GapCode;
  /** The name, path or part that the gap is about; empty when it is about the whole question. */
  readonly about: string;
}

export interface TouchAnswer {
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
  readonly gaps: readonly Gap[];
  readonly degraded: readonly DegradedCode[];
  /** Absent when nothing was read. */
  readonly watermark?: Watermark;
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

export interface BackEndStatus {
  readonly id: BackEndId;
  readonly state: BackEndState;
}

/** One question that is not `touch`, about one target. */
export interface BackEndQuestion {
  readonly worktree: string;
  readonly kind: QuestionKind;
  readonly target: TargetRef;
  readonly depth?: number | undefined;
  readonly limit?: number | undefined;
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
  /** A back-end without it answers `touch` only. */
  answer?(question: BackEndQuestion): Promise<Section<unknown>>;
  /** What a search reads. Only the alpha back-end has this and `searchText`; lists of the others are checked with it. */
  snapshot?(worktree: string): Promise<MapSnapshot>;
  /** Whole words in the files of one snapshot. */
  searchText?(worktree: string, words: readonly string[], options: SearchOptions): Promise<TextHits>;
  /** Those of `folders` that hold a `package.json`. Only the alpha back-end has this. */
  packageFolders?(worktree: string, folders: readonly string[]): Promise<readonly string[]>;
}

/** The repository of the question has no index that the Code Map can read. */
export class NotInRepo extends Error {
  override readonly name = 'NotInRepo';
}

/** The Code Map, or what it reads from, was closed. */
export class MapClosed extends Error {
  override readonly name = 'MapClosed';
}
