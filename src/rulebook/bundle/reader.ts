/** The most entries a folder listing looks at. */
export const BUNDLE_MAX_ENTRIES = 5000;
/** The most names a listed path has, its file name included. */
export const BUNDLE_MAX_LEVELS = 12;

export type BundleListing = { readonly paths: readonly string[]; readonly truncated: boolean } | { readonly missing: true };
export type BundleText = { readonly kind: 'ok'; readonly text: string } | { readonly kind: 'missing' | 'refused' };

export interface BundleReader {
  list(): Promise<BundleListing>;
  readText(path: string): Promise<BundleText>;
}

export function createFolderReader(_dir: string): BundleReader {
  return { list: async () => ({ paths: [], truncated: false }), readText: async () => ({ kind: 'missing' }) };
}

export function createTextsReader(_texts: ReadonlyMap<string, string>): BundleReader {
  return { list: async () => ({ paths: [], truncated: false }), readText: async () => ({ kind: 'missing' }) };
}
