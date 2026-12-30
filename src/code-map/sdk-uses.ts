/**
 * The SDK symbols that files use (D-14), with what the catalog says of each. A use is reported and never judged: nothing
 * here says what to make of it. The imports and reference sites are those of the index, and the facts are those of the
 * catalog's one lookup, which the caller hands in.
 *
 * A symbol is named by its catalog key: `node:fs#readFileSync`, `express`, `@babel/core#transform`. A named import is a
 * use of that name. Where a whole module has a name (`import fs from 'fs'`), the members that are read from it are the
 * uses, and the module itself is one where no member is read.
 */
import { isBuiltin } from 'node:module';

import type { RefSite, Span } from '../facts/index.ts';
import type { SdkDeps, SdkFact, SdkPlace, SdkUse, SourceUses } from './types.ts';

export type { SourceUses } from './types.ts';

/** The most places of one symbol that are given. */
const SDK_PLACES = 10;

/** A package, with its scope and a path below it. A relative path, an alias such as `@/x` or `~/x` and a scheme are none. */
const PACKAGE = /^(?:@([a-z0-9~-][a-z0-9._~-]*)\/)?([a-z0-9-][a-z0-9._~-]*)(?:\/.*)?$/i;

interface Module {
  /** The platform of the SDKs that can list its symbols. */
  readonly platform: string;
  /** The catalog's key of the module; a member stands after `#`. */
  readonly key: string;
}

/** What a specifier names; undefined where it names no SDK. A computed import has no specifier. */
function moduleOf(specifier: string): Module | undefined {
  if (specifier.startsWith('node:') || isBuiltin(specifier)) return { platform: 'node', key: `node:${specifier.replace(/^node:/, '')}` };
  const [, scope, name] = PACKAGE.exec(specifier) ?? [];
  if (name === undefined) return undefined;
  return { platform: `types/${scope === undefined ? name : `${scope}__${name}`}`, key: specifier };
}

/** Whether a binding names the module as a whole. */
const whole = (imported: string): boolean => imported === 'default' || imported === '*';

/** A member of a module as its key names it, and the whole-module names that it is read through. */
interface Member {
  readonly name: string;
  readonly through: readonly string[];
}

/**
 * The member that a member reference names; undefined where the object that it is read from is not known well enough.
 * `bindings` are the names that the file gives to the module and to what is in it, each with what it imports.
 */
function memberOf(member: RefSite, objects: readonly RefSite[], bindings: ReadonlyMap<string, string>): Member | undefined {
  // The object ends one character, or two with `?.`, before its member.
  const object = objects.find((site) => site.span.endLine === member.span.startLine && [1, 2].includes(member.span.startColumn - site.span.endColumn));
  if (object === undefined) {
    // With a named import, the member could be one of that name. Without one, it can only be one of the module.
    const all = [...bindings].filter(([, imported]) => whole(imported));
    return all.length < bindings.size ? undefined : { name: member.name, through: all.map(([local]) => local) };
  }
  const imported = bindings.get(object.name);
  if (imported === undefined) return undefined;
  return whole(imported) ? { name: member.name, through: [object.name] } : { name: `${imported}.${member.name}`, through: [] };
}

interface Found {
  readonly symbol: string;
  readonly platform: string;
  readonly span: Span;
}

/** The uses of one file, by place. */
function usesOfFile(file: SourceUses): Found[] {
  const objects = file.refSites.filter((site) => site.kind !== 'member');
  const found: Found[] = [];
  for (const specifier of new Set(file.imports.map((site) => site.path))) {
    const module = moduleOf(specifier);
    if (module === undefined) continue;
    const { key, platform } = module;
    const imports = file.imports.filter((site) => site.path === specifier);
    const bindings = new Map(imports.flatMap((site) => (site.bindings ?? []).map((binding) => [binding.local, binding.imported] as const)));
    /** The whole-module names of which a member is read. */
    const read = new Set<string>();
    for (const site of file.refSites) {
      if (site.kind !== 'member' || site.importPath !== specifier) continue;
      const member = memberOf(site, objects, bindings);
      if (member === undefined) continue;
      for (const local of member.through) read.add(local);
      found.push({ symbol: `${key}#${member.name}`, platform, span: site.span });
    }
    for (const { bindings: bound = [], span } of imports) {
      for (const { imported } of bound) if (!whole(imported)) found.push({ symbol: `${key}#${imported}`, platform, span });
      // The module itself: an import that binds no name, or a name of the whole module of which no member is read.
      if (bound.length === 0 || bound.some(({ imported, local }) => whole(imported) && !read.has(local))) found.push({ symbol: key, platform, span });
    }
  }
  return found.sort((a, b) => a.span.startLine - b.span.startLine || a.span.startColumn - b.span.startColumn);
}

export interface SdkUses {
  /** One row for each symbol, in the order in which the files first use it. */
  readonly uses: SdkUse[];
  /** True when there was no SDK to ask about one of the uses. */
  readonly missing: boolean;
  /** True when a symbol has more places than are given. */
  readonly cut: boolean;
}

/** What each SDK of the symbol's platform says of it; null where none of them lists it. */
function factsOf(symbol: string, sdks: readonly string[], deps: SdkDeps): SdkFact[] | null {
  const said = sdks.flatMap((sdk): SdkFact[] => {
    const found = deps.lookup(sdk, symbol);
    if (!('missing' in found)) return [{ sdk, facts: found }];
    return found.missing === 'symbol' ? [{ sdk, facts: null }] : [];
  });
  return said.some((each) => each.facts !== null) ? said : null;
}

/** The uses of `files`, which are read in their order. Without `deps`, every use is given and no facts are. */
export function sdkUses(files: readonly SourceUses[], deps: SdkDeps | undefined): SdkUses {
  const rows = new Map<string, { readonly platform: string; uses: number; readonly places: SdkPlace[] }>();
  let cut = false;
  for (const file of files) {
    for (const { symbol, platform, span } of usesOfFile(file)) {
      let row = rows.get(symbol);
      if (row === undefined) rows.set(symbol, (row = { platform, uses: 0, places: [] }));
      row.uses += 1;
      if (row.places.length < SDK_PLACES) row.places.push({ path: file.path, span, confidence: 'EXTRACTED' });
      else cut = true;
    }
  }
  const ids = deps?.ids() ?? [];
  let missing = false;
  const uses = [...rows].map(([symbol, { platform, uses: count, places }]): SdkUse => {
    // An SDK id is `<platform>:<version>`, so the platform of a type package is `types/<folder>`.
    const sdks = ids.filter((id) => id.startsWith(`${platform}:`));
    // A package without a type package has no facts anywhere; a built-in module has, once Node's data is there.
    missing ||= sdks.length === 0 && (ids.length === 0 || platform === 'node');
    return { symbol, uses: count, places, facts: deps === undefined ? null : factsOf(symbol, sdks, deps) };
  });
  return { uses, missing, cut };
}
