/**
 * The SDK Catalog's rows (SDK-01; ADR 33, Proposed). The catalog is one database per user, built on their machine from
 * their own sources. It is a cache: deleting it loses nothing a person wrote.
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
}

export interface SdkSymbolRow {
  /** `node:<module>#<Member.path>`, `node:<module>`, `global#<name>`, `lib#<name>` or `<specifier>#<name>`. */
  readonly key: string;
  readonly kind: string;
  readonly declaration: string | null;
  /** The number of the stability level as text (`1`, `1.1`, `0`), or null when unknown. */
  readonly stability: string | null;
  /** Whether the level is the symbol's own, its class's or its page's. Null when there is none. */
  readonly stabilityFrom: 'own' | 'class' | 'page' | null;
  readonly note: string | null;
  readonly replacement: string | null;
  readonly added: readonly string[];
  readonly deprecated: readonly string[];
  readonly removed: readonly string[];
  readonly sourceUrl: string;
  readonly privacyReason: string | null;
}

export interface Catalog {
  /** Put one SDK and all its symbols in place of what was there, in one transaction. A key given twice keeps the first. */
  replaceSdk(sdk: SdkRecord, rows: readonly SdkSymbolRow[]): void;
  sdks(platform: string): readonly SdkRecord[];
  symbol(sdkId: string, key: string): SdkSymbolRow | undefined;
  /** The names of the modules any SDK of `platform` has, without a `node:` prefix. */
  modules(platform: string): readonly string[];
  close(): void;
}
