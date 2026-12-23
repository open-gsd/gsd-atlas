/** The packages a project has installed, read as data (SDK-02; ADR 33, Proposed). Not implemented yet. */
export interface InstalledPackage {
  readonly dir: string;
  readonly version: string;
}

export interface InstalledPackages {
  find(name: string, from?: string): InstalledPackage | null;
  list(dir: string): readonly string[];
  readText(dir: string, file: string): string | null;
}

export function createInstalledPackages(_projectRoot: string): InstalledPackages {
  return { find: () => null, list: () => [], readText: () => null };
}
