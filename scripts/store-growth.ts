/**
 * What each more worktree adds to the store (ADR 65, first step). Not built yet.
 */
export const ANSWER_TABLES: readonly string[] = [];

export interface Amount {
  readonly rows: number;
  readonly bytes: number | null;
}

export interface StoreSizes {
  readonly sizes: 'dbstat' | 'pages';
  readonly fileBytes: number;
  readonly tables: Readonly<Record<string, Amount>>;
}

export interface GrowthStep extends StoreSizes {
  readonly worktrees: number;
  readonly unfinished: number;
  readonly added: { readonly worktrees: number; readonly fileBytes: number; readonly compilerAnswers: Amount; readonly rest: Amount } | null;
}

export interface GrowthOptions {
  readonly source: string;
  readonly counts: readonly number[];
  readonly change?: 'line' | 'none';
  readonly tmpDir?: string;
}

export interface GrowthReport {
  readonly commit: string;
  readonly steps: readonly GrowthStep[];
}

export function measureStore(_file: string, _options: { readonly dbstat?: boolean } = {}): StoreSizes {
  return { sizes: 'dbstat', fileBytes: 0, tables: {} };
}

export function measureGrowth(_options: GrowthOptions): Promise<GrowthReport> {
  return Promise.resolve({ commit: '', steps: [] });
}
