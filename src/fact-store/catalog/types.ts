/**
 * The rows of the catalog database (SDK-01, FOUND-06; ADR 33 and ADR 7, both Proposed): SDK facts, rules, memory links
 * and the sources they were read from. The catalog is one database per user, built on their machine from their own
 * sources. It is a cache: deleting it loses nothing a person wrote.
 */

/** One SDK as it was read. `id` is `<platform>:<version>[+<build>][~<variant>]`, for example `node:24.22.0`. */
export interface SdkRecord {
  readonly id: string;
  readonly platform: string;
  readonly version: string;
  readonly build: string | null;
  readonly variant: string | null;
  readonly sourceUrl: string;
  /** When the source was read, as an ISO 8601 time. */
  readonly readAt: string;
  /** The source's validator, for a later "has it changed" request. */
  readonly etag: string | null;
  readonly contentSha256: string;
  /** The version of the parser that made the rows. Absent: none was recorded. */
  readonly parser?: number;
}

export interface SdkSymbolRow {
  /** `node:<module>#<Member.path>`, `node:<module>`, `global#<name>`, `lib#<name>` or `<specifier>#<name>`. */
  readonly key: string;
  readonly kind: string;
  readonly declaration: string | null;
  /** The number of the stability level as text (`1`, `1.1`, `0`), or null when unknown. */
  readonly stability: string | null;
  /** Whether the level is the symbol's own, its page's or, for `class`, the nearest class's, object's or section's. Null when there is none. */
  readonly stabilityFrom: 'own' | 'class' | 'page' | null;
  readonly note: string | null;
  readonly replacement: string | null;
  readonly added: readonly string[];
  readonly deprecated: readonly string[];
  readonly removed: readonly string[];
  readonly sourceUrl: string;
  readonly privacyReason: string | null;
}

/** One SDK of a platform and what it says about one key, or undefined when it does not have the key. */
export interface SdkSymbolInSdk {
  readonly sdk: SdkRecord;
  readonly symbol: SdkSymbolRow | undefined;
}

/** Whose rules: Atlas's own, the shared folder's, or one repository's, named by its store id. */
export type RuleScope = 'builtin' | 'shared' | `repo:${string}`;

/** How sure Atlas is of a rule (ADR 32 decision 3, Proposed). */
export type RuleClass = 'exact_fact' | 'prose_interpreted' | 'authored';

export type RuleStatus = 'draft' | 'stable' | 'deprecated';

export interface RuleApprovedWay {
  readonly text: string;
  readonly example?: string;
}

/** What a rule checks, as the Rulebook wrote it. `kind` names the check; the catalog reads no other field. */
export type RuleCheckData = Readonly<Record<string, unknown>> & { readonly kind: string };

export interface RuleRow {
  readonly scope: RuleScope;
  readonly id: string;
  readonly class: RuleClass;
  readonly status: RuleStatus;
  /** Null is a rule that is served as guidance. */
  readonly check: RuleCheckData | null;
  readonly approvedWay: RuleApprovedWay | null;
  /** Where the rule comes from. */
  readonly source: string;
  readonly verifiedBy: string | null;
  readonly verifiedAt: string | null;
  readonly contentSha256: string;
  /** The rule's source has vanished: the rule stays readable with this mark (ADR 32 decision 11). */
  readonly stale: boolean;
}

export interface RuleFamilyRow {
  readonly id: string;
  readonly title: string;
  readonly platforms: readonly string[];
  readonly approvedWay: RuleApprovedWay | null;
  readonly class: RuleClass;
}

/** A link from a memory record to something in one repository (ADR 35, Proposed). No feature writes one yet. */
export interface MemoryLink {
  readonly record: string;
  readonly targetKind: string;
  readonly target: string;
  readonly link: string;
}

/** What is known about one downloaded source: its validator and, when the last try failed, why. */
export interface SourceRow {
  readonly url: string;
  readonly etag: string | null;
  /** When it was last read, as an ISO 8601 time, or null when it never was. */
  readonly readAt: string | null;
  readonly sha256: string | null;
  readonly lastFailure: string | null;
}

/**
 * Every write is one transaction: a reader sees the old rows or the new rows, and an interrupted write leaves the old
 * ones. Writing the same thing twice leaves the same rows as writing it once.
 */
export interface Catalog {
  /** Put one SDK and all its symbols in place of what was there. A key given twice keeps the first. */
  replaceSdk(sdk: SdkRecord, rows: readonly SdkSymbolRow[]): void;
  removeSdk(sdkId: string): void;
  sdks(platform: string): readonly SdkRecord[];
  symbol(sdkId: string, key: string): SdkSymbolRow | undefined;
  /** How many symbols the SDK has, or how many of one kind: 0 for one the catalog does not have. */
  symbolCount(sdkId: string, kind?: string): number;
  /** One row per SDK of `platform`, all read at one moment. */
  symbolAcross(platform: string, key: string): readonly SdkSymbolInSdk[];
  /** The names of the modules any SDK of `platform` has, without a `node:` prefix. */
  modules(platform: string): readonly string[];
  /**
   * Put the rules of one scope in place of what that scope had. An id given twice keeps the first. A row of another
   * scope is an error and nothing is written.
   */
  replaceRules(scope: RuleScope, rows: readonly RuleRow[]): void;
  /** The rules of the scopes asked for, scope by scope in the order asked, then by id. */
  rules(scopes: readonly RuleScope[]): readonly RuleRow[];
  markStale(scope: RuleScope, stale: boolean): void;
  /** Add each family, or replace the one with the same id. */
  putFamilies(rows: readonly RuleFamilyRow[]): void;
  families(): readonly RuleFamilyRow[];
  /** Add each link, or replace the one with the same record and target. */
  putMemoryLinks(repo: string, links: readonly MemoryLink[]): void;
  /** The links of one repository, or those of them that point at `target`. */
  memoryLinks(repo: string, target?: string): readonly MemoryLink[];
  source(url: string): SourceRow | undefined;
  /** Add the source, or replace the one with the same URL. */
  putSource(row: SourceRow): void;
  close(): void;
}
