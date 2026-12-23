export type Availability =
  | { readonly state: 'present' }
  | { readonly state: 'absent'; readonly lacking: readonly string[] }
  | { readonly state: 'unknown' };

export function availabilityOver(_input: {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly engines: string | null;
}): Availability {
  return { state: 'unknown' };
}
