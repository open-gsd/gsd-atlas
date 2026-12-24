/**
 * The built-in rule families as the judge asks them (RULE-01; ADR 32 decision 7, Proposed): data, plus one decide
 * function each, over facts the caller supplies. A family reads nothing and writes nothing.
 */
import type { ApiUse } from '../uses/analyse.ts';
import { NODE_FAMILIES } from './node.ts';
import { TYPESCRIPT_FAMILY } from './typescript.ts';

/**
 * What is known about one API: from the Node lines of the range and the newer ones that the catalog holds (every held
 * line without a range), or from the installed declarations that mark it, where the versions are empty. Level, note and
 * replacement come from the lines of the range alone.
 */
export interface ApiFacts {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  /** The level as text (`1.1`), or null when unknown. */
  readonly stability: string | null;
  readonly stability_from: 'own' | 'class' | 'page' | null;
  readonly note: string | null;
  /** The key the note names to use instead. */
  readonly replacement: string | null;
  /** The Node version of the document that is cited, where it is and when it was read. */
  readonly version: string;
  readonly source: string;
  readonly read_at: string;
  /** The versions are those of what holds the API, so they prove only where it is missing. */
  readonly lower_bound: boolean;
  /** No document of a line of the range describes the API, only newer ones do, so none of them gives it a level. */
  readonly undescribed?: true;
  /**
   * Node removed the API, and only its list of deprecations still names it (D-55). Nothing says since when it was there,
   * and it has no level.
   */
  readonly gone?: true;
}

export interface FactsPort {
  /**
   * The Node majors the facts are read from: the held ones from the lowest of the range on, and none when no line of the
   * range is held. Without a range, every held one.
   */
  readonly ready: readonly number[];
  /** The Node majors the range needs: every released one from its lowest to the newest. Without a range, none. */
  readonly needed: readonly number[];
  /** The released Node majors the range itself reaches. Absent: every one of `needed`. */
  readonly reached?: readonly number[];
  api(key: string): ApiFacts | null;
  isNodeModule(specifier: string): boolean;
  isGlobal(name: string): boolean;
  /**
   * Since which Node version a member of JavaScript's own objects is there, or null for every other key (D-53). Such a
   * member has no row, so `api` gives nothing for it. Absent: none is known.
   */
  builtinSince?(key: string): string | null;
  /** The marks of the project's installed TypeScript library and type packages. Absent: none were read. */
  readonly types?: TypeFactsPort;
}

export interface TypeFactsPort {
  /** The ids of the SDKs the marks are read from. */
  readonly sdks: readonly string[];
  /** The facts of a key that is marked deprecated, or null. A member of instances alone is never one. */
  deprecated(key: string): ApiFacts | null;
}

export interface Context {
  /** The range of Node versions the project promises, or null when it promises none. */
  readonly engines: string | null;
}

export interface Fact {
  readonly statement: string;
  readonly citation: {
    readonly source: string;
    readonly url?: string;
    readonly read_at_version?: string;
    readonly read_at?: string;
    readonly verified_by?: string;
  };
}

/** A finding of one use, and the key it is counted and allowed by. */
export interface Found {
  readonly found: 'break' | 'advice';
  readonly key: string;
  readonly approved_way: { readonly text: string; readonly example?: string };
  readonly facts: readonly Fact[];
  /** The use is of a global that browsers have too, so it blocks only in a file that loads a Node module (D-54). */
  readonly shared?: true;
  /** A second finding of the same rule about the use, under another key: the module of a member that is itself named. */
  readonly also?: Found;
}

/** What a family says of one use: nothing, or what it found. */
export type Decision = 'pass' | Found;

export interface Family {
  readonly id: `atlas/${string}`;
  readonly platforms: readonly string[];
  /** Why the family cannot be decided with these facts at all, or null when it can. */
  unchecked(facts: FactsPort, context: Context): 'sdk_facts_missing' | 'engines_range_missing' | 'typescript_facts_missing' | null;
  decide(use: ApiUse, facts: FactsPort, context: Context): Decision;
}

/**
 * A rule with facts from two sources has a part for each, under one id: a part that cannot be decided is listed unchecked
 * while the other still decides. The parts of a rule never find the same key.
 */
export const FAMILIES: readonly Family[] = [...NODE_FAMILIES, TYPESCRIPT_FAMILY];
