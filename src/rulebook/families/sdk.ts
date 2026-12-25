/**
 * What one SDK is to the decisions of the built-in families, which are written once in `policy.ts` (D-60; ADR 32,
 * Proposed). An SDK gives its facts through the facts port and describes them here. A description holds data and readers:
 * it never says that a use breaks or advises, and it makes no finding.
 */
import type { Availability } from '../node-range.ts';
import type { ApiUse } from '../uses/analyse.ts';
import type { ApiFacts, Context, FactsPort, Family, Found } from './index.ts';
import type { Nouns } from './wording.ts';

/**
 * The words for each way that keeps a missing API behind a test. Which of them a finding says, the policy decides
 * (`policy.ts`).
 */
export interface KeepWays {
  /** Load the module behind a version test. */
  readonly load: string;
  /** Import the module as a whole and test for the member of `key`, with an example where one can be written. */
  readonly importWhole: (key: string) => Found['approved_way'];
  /** Test before the use. */
  readonly test: string;
}

/** What a fact's own level word means. */
export type Level = 'stable' | 'experimental' | 'deprecated' | 'legacy';

export interface Sdk {
  readonly platform: string;
  readonly nouns: Nouns;
  /** The versions a project runs on, or null when it declares none. */
  readonly targetOf: (context: Context) => string | null;
  /** Why a rule about versions is not checked without a target. */
  readonly noTarget: NonNullable<ReturnType<Family['unchecked']>>;
  /** Null: the fact states no level. */
  readonly levelOf: (api: Pick<ApiFacts, 'stability'>) => Level | null;
  /** The module of the SDK that a key is of, the key itself for a module; null for a name of none, such as a global. */
  readonly moduleOf: (key: string) => string | null;
  /** The keys of the members that hold the member of `key`, the nearest first. */
  readonly holdersOf: (key: string) => readonly string[];
  /** Where an API with these versions is missing in `target`. */
  readonly over: (api: Pick<ApiFacts, 'added' | 'removed'>, target: string) => Availability;
  /** The part of `target` that a version test for `range` lets through, or null when it lets none through. */
  readonly narrowed: (target: string, range: string) => string | null;
  /** The lowest version that a target, or a range that the file compares with, names. */
  readonly startOf: (range: string) => string;
  /** The release line that a version is of, as `FactsPort.needed` numbers them. */
  readonly lineOf: (version: string) => number;
  /** The order of two versions, as a sort takes it. */
  readonly compare: (a: string, b: string) => number;
  /** Whether another platform has the name too, so that it blocks only in a file that loads a module of the SDK (D-54). */
  readonly shared: (key: string) => boolean;
  /** The words that say who else has a shared name, with a `{way}` slot for the approved way. */
  readonly sharedWords: (key: string) => string;
  /** Whether a file may put a thing of its own under the name, by giving the name a value. */
  readonly replaceable: (key: string) => boolean;
  /** A second way that Atlas names beside `replacement` for a use of `key`, or undefined. */
  readonly pairOf: (key: string, replacement: string) => string | undefined;
  readonly keep: KeepWays;
}

/** A use that a source of facts may call deprecated: the key a finding names, how its fact names it, and the fact. */
export interface Marked {
  readonly key: string;
  readonly subject: string;
  readonly api: ApiFacts;
}

/** A level that the one decision on deprecation speaks of. */
export type Spoken = Extract<Level, 'deprecated' | 'legacy'>;

/** A source of deprecations, as the one decision on deprecation reads it. */
export interface Marks {
  /** What the source has of the use, or null. */
  readonly of: (use: ApiUse, facts: FactsPort) => Marked | null;
  /** The sentence that states the fact, with `{subject}`, `{api}` and `{version}` slots. */
  readonly stated: Readonly<Record<Spoken, string>>;
  /** The approved way where no replacement is named. */
  readonly general: Readonly<Record<Spoken, string>>;
  /** Whether an agent may be sent to `key`. */
  readonly usable: (key: string, facts: FactsPort, context: Context) => boolean;
  /** The words that send an agent to `replacement`. */
  readonly instead: (use: ApiUse, replacement: string, facts: FactsPort, context: Context) => string;
  /** Whether another platform has what is marked too. */
  readonly shared: (use: ApiUse, marked: Marked, facts: FactsPort) => boolean;
}
