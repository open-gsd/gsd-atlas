import type { ApiUse } from '../uses/analyse.ts';

export interface ApiFacts {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly stability: string | null;
  readonly stability_from: 'own' | 'class' | 'page' | null;
  readonly note: string | null;
  readonly replacement: string | null;
  readonly version: string;
  readonly source: string;
  readonly read_at: string;
  readonly lower_bound: boolean;
}

export interface FactsPort {
  readonly ready: readonly number[];
  readonly needed: readonly number[];
  api(key: string): ApiFacts | null;
  isNodeModule(specifier: string): boolean;
  isGlobal(name: string): boolean;
}

export interface Family {
  readonly id: string;
  readonly platforms: readonly string[];
  decide(use: ApiUse): 'pass';
}

export const FAMILIES: readonly Family[] = [];
