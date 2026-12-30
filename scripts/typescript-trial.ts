/** The trial of two compilers on one repository (plan 06-26, D-25). Stub: the types and signatures the tests name. */

/** What one side answered at one place: a reference site, or the declaring end of a relation. */
export interface Answer {
  /** Repo-relative POSIX path. */
  readonly path: string;
  /** One-based. */
  readonly line: number;
  /** Zero-based, in UTF-16 code units. */
  readonly column: number;
  readonly name: string;
  readonly targets: readonly string[];
}

export interface Example {
  readonly path: string;
  readonly line: number;
  readonly name: string;
  readonly first: readonly string[];
  readonly second: readonly string[];
}

export interface Sorted {
  readonly count: number;
  readonly examples: readonly Example[];
}

export interface Comparison {
  readonly equal: Sorted;
  readonly onlyFirst: Sorted;
  readonly onlySecond: Sorted;
  readonly different: Sorted;
}

/** One relation as the worker reports it: both ends by the name token of the declaration (zero-based row). */
export interface RelationMessage {
  readonly relation: string;
  readonly from: { readonly path: string; readonly row: number; readonly col: number; readonly name: string };
  readonly to: { readonly path: string; readonly row: number; readonly col: number; readonly name: string };
}

export interface TrialCompiler {
  /** What the report calls the side. */
  readonly id: string;
  /** The version the worker must report; another one means the side did not answer. */
  readonly version: string;
  /** The compiler package that is copied into the clone as its own compiler, or null for the one Atlas ships. */
  readonly packageDir: string | null;
  /** The package with its native program, copied beside it. */
  readonly programDir?: string;
  /** A memory limit for this side's worker, in megabytes; absent for the limit Atlas derives from the machine. */
  readonly rssLimitMb?: number;
}

export interface TrialOptions {
  readonly repo: string;
  readonly commit: string;
  readonly runs?: number;
  /** Install the clone's dependencies with `npm ci --ignore-scripts`. */
  readonly install?: boolean;
  /** Ask the npm registry for the installed size of each platform package. */
  readonly registry?: boolean;
  /** Keep the folder the trial made. */
  readonly keep?: boolean;
  readonly compilers?: readonly [TrialCompiler, TrialCompiler];
  readonly log?: (line: string) => void;
}

export interface TrialFailure {
  readonly side: string;
  readonly run: number;
  readonly step: string;
  readonly code: string;
  readonly message: string;
}

export interface TrialResult {
  readonly report: string;
  /** The folder the trial made, when it was kept. */
  readonly folder: string | null;
  readonly sitesAsked: number;
  readonly sites: Comparison;
  readonly relations: Comparison;
  readonly edges: Comparison;
  readonly failures: readonly TrialFailure[];
}

const NOTHING: Sorted = { count: 0, examples: [] };
const NO_COMPARISON: Comparison = { equal: NOTHING, onlyFirst: NOTHING, onlySecond: NOTHING, different: NOTHING };

export function compareAnswers(_first: Iterable<Answer>, _second: Iterable<Answer>): Comparison {
  return NO_COMPARISON;
}

export function relationAnswers(_messages: Iterable<RelationMessage>): Answer[] {
  return [];
}

export async function runTrial(_options: TrialOptions): Promise<TrialResult> {
  return { report: '', folder: null, sitesAsked: 0, sites: NO_COMPARISON, relations: NO_COMPARISON, edges: NO_COMPARISON, failures: [] };
}
