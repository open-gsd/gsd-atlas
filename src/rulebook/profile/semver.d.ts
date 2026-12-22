// `semver` ships no types. Only the functions the Rulebook calls are declared here.
declare module 'semver' {
  /** The lowest version the range allows; null when it allows none. Throws on a range it cannot parse. */
  export function minVersion(range: string): { readonly version: string; readonly major: number } | null;
  /** The range in its normal form, or null when it cannot be parsed. */
  export function validRange(range: string): string | null;
  /** True when `version` is greater than every version the range allows. */
  export function gtr(version: string, range: string): boolean;
  /** The version in its normal form, or null when it is not one. */
  export function valid(version: string): string | null;
  export function satisfies(version: string, range: string): boolean;
}
