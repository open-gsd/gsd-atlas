/**
 * The one typed question of the SDK Catalog (SDK-03; ADR 33 decisions 1 and 5, Proposed): what one SDK says about one
 * symbol. A symbol key means something only within one SDK id, so no other version, build or variant ever answers for
 * it. A lookup reads the catalog and nothing else: it fetches nothing and writes nothing.
 */
import type { Catalog, SdkSymbolRow } from '../fact-store/index.ts';

/** The parts of an SDK id, `<platform>:<version>[+<build>][~<variant>]`, for example `node:24.22.0`. */
export interface SdkIdParts {
  readonly platform: string;
  readonly version: string;
  readonly build?: string | null;
  readonly variant?: string | null;
}

export interface SdkAvailability {
  readonly platform: string;
  /** Lists, since one change can reach several release lines. */
  readonly introduced: readonly string[];
  readonly deprecated: readonly string[];
  readonly obsoleted: readonly string[];
  /** The new name, where the source names one. No Node source does. */
  readonly renamed: string | null;
  readonly replacement: string | null;
}

export interface SymbolFacts {
  readonly declaration: string | null;
  readonly availability: readonly SdkAvailability[];
  /** The category of a required-reason API. No Node or TypeScript source has one, so it is null for theirs. */
  readonly privacy_reason: string | null;
  /** Where the symbol's facts were read. */
  readonly source: string;
  /** When, as an ISO 8601 time. */
  readonly read_at: string;
}

/** The facts, or what is missing: the SDK from the catalog, or the symbol from an SDK it has. */
export type LookupResult = SymbolFacts | { readonly missing: 'sdk' | 'symbol' };

const PART = '[^:+~]+';
const ONE_PART = new RegExp(`^${PART}$`);
const SDK_ID = new RegExp(`^(${PART}):(${PART})(?:\\+(${PART}))?(?:~(${PART}))?$`);

function part(name: keyof SdkIdParts, value: string): string {
  if (!ONE_PART.test(value)) throw new RangeError(`the ${name} of an SDK id cannot be empty or hold ':', '+' or '~'`);
  return value;
}

/** The id of an SDK. A part that would let two SDKs share an id is refused with a `RangeError`. */
export function sdkId({ platform, version, build = null, variant = null }: SdkIdParts): string {
  const base = `${part('platform', platform)}:${part('version', version)}`;
  const built = build === null ? base : `${base}+${part('build', build)}`;
  return variant === null ? built : `${built}~${part('variant', variant)}`;
}

/** The parts of `text`, or undefined when it is not an SDK id. */
export function parseSdkId(text: string): Required<SdkIdParts> | undefined {
  const found = SDK_ID.exec(text);
  if (found === null) return undefined;
  const [, platform = '', version = '', build, variant] = found;
  return { platform, version, build: build ?? null, variant: variant ?? null };
}

const availabilityOf = (platform: string, symbol: SdkSymbolRow): SdkAvailability => ({
  platform,
  introduced: symbol.added,
  deprecated: symbol.deprecated,
  obsoleted: symbol.removed,
  renamed: null,
  replacement: symbol.replacement,
});

export function lookup(catalog: Catalog, symbol: string, id: string): LookupResult {
  const platform = parseSdkId(id)?.platform;
  if (platform === undefined) return { missing: 'sdk' };
  // One read for the SDK and the symbol, so the date is never that of another read of the SDK.
  const found = catalog.symbolAcross(platform, symbol).find((entry) => entry.sdk.id === id);
  if (found === undefined) return { missing: 'sdk' };
  if (found.symbol === undefined) return { missing: 'symbol' };
  return {
    declaration: found.symbol.declaration,
    availability: [availabilityOf(platform, found.symbol)],
    privacy_reason: found.symbol.privacyReason,
    source: found.symbol.sourceUrl,
    read_at: found.sdk.readAt,
  };
}
