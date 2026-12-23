/**
 * Node's API data as catalog rows (SDK-01; ADR 33, Proposed): one row for every API of a whole document, or of one page
 * of it, under the key that code imports it by. The document is downloaded, so it is untrusted: its shape is checked,
 * only its own keys are read, a heading that names no plain member gives no row, the walk has a depth limit, and nothing
 * is evaluated.
 *
 * Keys are `node:<module>`, `node:<module>#<Member.path>`, `global#<name>` and `node:process#<name>`. A member no import
 * can reach (an instance member or an event) has a second `#`, which no import produces.
 */
import { createHash } from 'node:crypto';

import type { SdkRecord, SdkSymbolRow } from '../../fact-store/index.ts';
import { ownerOf, pageOf } from './owners.ts';
import { stabilityMajor } from './stability.ts';

export interface ParseNodeApiOptions {
  /** The Node version the document is of, with or without a leading `v`. */
  readonly version: string;
  /** Where the document is, for citations. */
  readonly sourceUrl: string;
  readonly readAt: string;
}

export type NodeApiError = 'invalid_version' | 'not_a_document' | 'no_apis';

export type ParsedNodeApi =
  | {
      readonly sdk: SdkRecord;
      /** Sorted by key, one row each. */
      readonly symbols: readonly SdkSymbolRow[];
      /** The headings that gave no row: options, error codes, prose sections and members without a plain name. */
      readonly skipped: number;
    }
  | { readonly error: NodeApiError };

const VERSION = /^v?(\d+\.\d+\.\d+)$/;
const MEMBER_NAME = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const EVENT_NAME = /^[A-Za-z0-9_$.:-]+$/;
/** A heading that names an API starts with it, after at most one of these labels. */
const HEADING = /^(?:Class: |Static method: |Event: )?`([^`]+)`/;
const SUB_LEVEL = /^\.(\d+)\b/;
const SOURCE = /^doc\/api\/([A-Za-z0-9_.-]+)\.md$/;
const MAX_NAME_LENGTH = 200;
/** Real documents nest about five levels. */
const MAX_DEPTH = 32;

type Entry = Readonly<Record<string, unknown>>;

const entryOf = (value: unknown): Entry | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Entry) : undefined;
const own = (entry: Entry, name: string): unknown => (Object.hasOwn(entry, name) ? entry[name] : undefined);
const listOf = (entry: Entry, name: string): readonly unknown[] => {
  const value = own(entry, name);
  return Array.isArray(value) ? value : [];
};
const textOf = (entry: Entry, name: string): string | null => {
  const value = own(entry, name);
  return typeof value === 'string' && value !== '' ? value : null;
};
const stemOf = (entry: Entry): string | undefined => SOURCE.exec(textOf(entry, 'source') ?? '')?.[1];

/** Stability levels run from 0 to 3. A sub-level such as 1.1 is in the number, or starts the marker's text. */
function stabilityOf(entry: Entry): string | null {
  const value = own(entry, 'stability');
  if (typeof value !== 'number' || stabilityMajor(String(value)) === null) return null;
  const sub = Number.isInteger(value) ? SUB_LEVEL.exec(textOf(entry, 'stabilityText') ?? '')?.[1] : undefined;
  return sub === undefined ? String(value) : `${String(value)}.${sub}`;
}

/** `meta.added`, which is one version or a list of them. */
function addedOf(entry: Entry): readonly string[] {
  const meta = entryOf(own(entry, 'meta'));
  if (meta === undefined) return [];
  const added = own(meta, 'added');
  return (Array.isArray(added) ? added : [added]).flatMap((value) => (typeof value === 'string' ? (VERSION.exec(value)?.[1] ?? []) : []));
}

/** The code span a heading starts with, or undefined when it names no API. */
const headingCode = (entry: Entry): string | undefined => HEADING.exec(textOf(entry, 'textRaw') ?? '')?.[1];

/** The dotted name at the start of a heading's code, or undefined when a part of it is no identifier. */
function dottedName(entry: Entry): readonly string[] | undefined {
  const name = headingCode(entry)?.split(/[(\s=]/, 1)[0] ?? '';
  if (name === '' || name.length > MAX_NAME_LENGTH) return undefined;
  const parts = name.split('.');
  return parts.every((part) => MEMBER_NAME.test(part)) ? parts : undefined;
}

function eventName(entry: Entry): string | undefined {
  const name = headingCode(entry)?.replace(/^'(.*)'$/, '$1');
  return name !== undefined && name.length <= MAX_NAME_LENGTH && EVENT_NAME.test(name) ? name : undefined;
}

interface Context {
  /** The page that documents the entry. */
  readonly stem: string;
  /** What the unimportable keys of this page start with. */
  readonly pageKey: string;
  /** The page's level, or null under a section whose own level differs from it. */
  readonly pageStability: string | null;
  readonly inClass?: { readonly name: string; readonly key: string; readonly stability: string | null };
  /** The object a section of the global page is named after: its bare members are members of that object. */
  readonly object?: string;
  readonly depth: number;
}

const pageKeyOf = (stem: string): string => {
  const about = pageOf(stem);
  if ('global' in about) return 'global';
  return `node:${'specifier' in about ? about.specifier : stem}`;
};

type MemberList = 'methods' | 'properties' | 'events' | 'classMethods';
const KINDS: Readonly<Record<MemberList, string>> = { methods: 'method', properties: 'property', events: 'event', classMethods: 'method' };

interface Walked {
  readonly rows: ReadonlyMap<string, readonly SdkSymbolRow[]>;
  readonly skipped: number;
}

/** Every entry of the document, as candidate rows by key. */
function walk(document: Entry, sourceUrl: string): Walked {
  const rows = new Map<string, SdkSymbolRow[]>();
  /** The page level of each module that only the members of another module's page name, such as `<module>/promises`. */
  const derived = new Map<string, string | null>();
  let skipped = 0;
  const documentStem = stemOf(document);

  const pages = [...listOf(document, 'modules'), ...listOf(document, 'globals'), ...listOf(document, 'miscs')];
  const stemOfPage = (entry: Entry): string | undefined => stemOf(entry) ?? documentStem ?? textOf(entry, 'name') ?? undefined;
  /** The modules with a page of their own in this document: a class's heading may name one of them from another page. */
  const modules = new Set(
    pages.flatMap((value) => {
      const entry = entryOf(value);
      const stem = entry === undefined ? undefined : stemOfPage(entry);
      const about = stem === undefined ? undefined : pageOf(stem);
      return about !== undefined && 'specifier' in about ? [about.specifier] : [];
    }),
  );

  function add(key: string, kind: string, entry: Entry, context: Pick<Context, 'pageStability' | 'inClass'>): void {
    const mine = stabilityOf(entry);
    const ofClass = context.inClass?.stability ?? null;
    // The entry's own level, else its class's, else its page's.
    const [stability, stabilityFrom]: readonly [string | null, SdkSymbolRow['stabilityFrom']] =
      mine !== null
        ? [mine, 'own']
        : ofClass !== null
          ? [ofClass, 'class']
          : [context.pageStability, context.pageStability === null ? null : 'page'];
    const row: SdkSymbolRow = {
      key,
      kind,
      declaration: textOf(entry, 'textRaw'),
      stability,
      stabilityFrom,
      note: textOf(entry, 'stabilityText'),
      replacement: null,
      added: addedOf(entry),
      deprecated: [],
      removed: [],
      sourceUrl,
      privacyReason: null,
    };
    const known = rows.get(key);
    if (known === undefined) rows.set(key, [row]);
    else known.push(row);
  }

  /** The key of a name written on a page outside a class, and the module it is imported from. */
  function ownedKey(parts: readonly string[], context: Context, isClass: boolean): { readonly key: string; readonly specifier?: string } {
    const receiver = parts.length > 1 ? (parts[0] as string) : (context.object ?? '');
    const path = parts.length > 1 ? parts.slice(1).join('.') : (parts[0] as string);
    let owner = ownerOf(receiver, context.stem);
    if (isClass && 'instance' in owner && modules.has(receiver)) owner = { specifier: receiver };
    if ('global' in owner) return { key: `global#${path}` };
    if ('instance' in owner) return { key: `${context.pageKey}#${receiver === '' ? context.stem : receiver}#${path}` };
    const inside = owner.path === undefined ? '' : `${owner.path}.`;
    return { key: `node:${owner.specifier}#${inside}${path}`, specifier: owner.specifier };
  }

  function outside(parts: readonly string[], context: Context, isClass = false): string {
    const { key, specifier } = ownedKey(parts, context, isClass);
    if (specifier !== undefined && !derived.has(specifier)) derived.set(specifier, context.pageStability);
    return key;
  }

  function member(value: unknown, list: MemberList, context: Context): void {
    const entry = entryOf(value);
    const { inClass } = context;
    if (entry !== undefined && list === 'events') {
      const name = eventName(entry);
      if (name !== undefined) {
        add(`${inClass?.key ?? context.pageKey}#event#${name}`, 'event', entry, context);
        return;
      }
    }
    const parts = entry === undefined || list === 'events' ? undefined : dottedName(entry);
    if (entry === undefined || parts === undefined) {
      skipped += 1;
      return;
    }
    let key: string;
    let kind = KINDS[list];
    if (inClass === undefined) {
      key = outside(parts, context);
      if (key.indexOf('#') !== key.lastIndexOf('#')) kind = `instance-${kind}`;
    } else {
      // A member written on the class's own name, or listed as static, is reached through the imported class.
      const onClass = parts.length > 1 && parts[0] === inClass.name;
      const rest = parts.length > 1 ? parts.slice(1).join('.') : (parts[0] as string);
      if (list === 'classMethods' || onClass) key = `${inClass.key}.${rest}`;
      else {
        key = `${inClass.key}#${rest}`;
        kind = `instance-${kind}`;
      }
    }
    add(key, kind, entry, context);
  }

  function classEntry(value: unknown, context: Context): void {
    const entry = entryOf(value);
    const parts = entry === undefined ? undefined : dottedName(entry);
    if (entry === undefined || parts === undefined) {
      skipped += 1;
      return;
    }
    const key = outside(parts, context, true);
    add(key, 'class', entry, { pageStability: context.pageStability });
    const inClass = { name: parts.at(-1) as string, key, stability: stabilityOf(entry) };
    children(entry, { ...context, inClass, depth: context.depth + 1 });
  }

  function children(container: Entry, context: Context): void {
    if (context.depth > MAX_DEPTH) {
      skipped += 1;
      return;
    }
    for (const list of ['modules', 'miscs', 'globals']) {
      for (const value of listOf(container, list)) {
        skipped += 1;
        const nested = entryOf(value);
        if (nested === undefined) continue;
        const object = 'global' in pageOf(context.stem) ? /^`([A-Za-z_$][A-Za-z0-9_$]*)`$/.exec(textOf(nested, 'textRaw') ?? '')?.[1] : undefined;
        const level = stabilityOf(nested);
        const differs = level !== null && stabilityMajor(level) !== stabilityMajor(context.pageStability);
        children(nested, {
          ...context,
          ...(object === undefined ? {} : { object }),
          pageStability: differs ? null : context.pageStability,
          depth: context.depth + 1,
        });
      }
    }
    for (const value of listOf(container, 'classes')) classEntry(value, context);
    for (const list of ['methods', 'properties', 'events'] as const) for (const value of listOf(container, list)) member(value, list, context);
    if (context.inClass === undefined) return;
    for (const value of listOf(container, 'classMethods')) member(value, 'classMethods', context);
    // A constructor is the class, which has its row.
    skipped += listOf(container, 'ctors').length;
  }

  for (const value of pages) {
    const entry = entryOf(value);
    const stem = entry === undefined ? undefined : stemOfPage(entry);
    if (entry === undefined || stem === undefined) {
      skipped += 1;
      continue;
    }
    const about = pageOf(stem);
    const type = own(entry, 'type');
    if ('specifier' in about && !about.secondary && (type === 'module' || type === 'global')) {
      add(`node:${about.specifier}`, 'module', entry, { pageStability: null });
    } else skipped += 1;
    children(entry, { stem, pageKey: pageKeyOf(stem), pageStability: stabilityOf(entry), depth: 0 });
  }

  // The document's own lists hold members of pages that have no entry there, such as the global object's.
  const loose = (entry: unknown): Context | undefined => {
    const record = entryOf(entry);
    const stem = record === undefined ? undefined : (stemOf(record) ?? documentStem);
    return stem === undefined ? undefined : { stem, pageKey: pageKeyOf(stem), pageStability: null, depth: 0 };
  };
  for (const value of listOf(document, 'classes')) {
    const context = loose(value);
    if (context === undefined) skipped += 1;
    else classEntry(value, context);
  }
  for (const list of ['methods', 'properties', 'events'] as const) {
    for (const value of listOf(document, list)) {
      const context = loose(value);
      if (context === undefined) skipped += 1;
      else member(value, list, context);
    }
  }

  for (const [specifier, pageStability] of derived) {
    if (!rows.has(`node:${specifier}`)) add(`node:${specifier}`, 'module', {}, { pageStability });
  }
  return { rows, skipped };
}

/** Whether an entry itself marks its API as something other than stable. */
const isMarked = (row: SdkSymbolRow): boolean => row.stabilityFrom === 'own' && stabilityMajor(row.stability) !== 2;

/**
 * One row of the entries that name one API. The entry that says when it was added decides which page it is of. Entries
 * that remain are overloads or two pages' words, and a marker that not all of them carry does not speak for the API.
 */
function merged(candidates: readonly SdkSymbolRow[]): SdkSymbolRow {
  const dated = candidates.filter((row) => row.added.length > 0);
  const pool = dated.length > 0 ? dated : candidates;
  const unmarked = pool.filter((row) => !isMarked(row));
  return unmarked.find((row) => stabilityMajor(row.stability) === 2) ?? unmarked[0] ?? (pool[0] as SdkSymbolRow);
}

export function parseNodeApi(json: unknown, { version: given, sourceUrl, readAt }: ParseNodeApiOptions): ParsedNodeApi {
  const version = VERSION.exec(given)?.[1];
  if (version === undefined) return { error: 'invalid_version' };
  const document = entryOf(json);
  if (document === undefined) return { error: 'not_a_document' };

  const { rows, skipped } = walk(document, sourceUrl);
  if (rows.size === 0) return { error: 'no_apis' };
  const symbols = [...rows.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, candidates]) => merged(candidates));

  let contentSha256: string;
  try {
    // The hash of the parsed document; a caller that has the downloaded bytes puts theirs in its place.
    contentSha256 = createHash('sha256').update(JSON.stringify(document)).digest('hex');
  } catch {
    // Nested deeper than it can be written again.
    return { error: 'not_a_document' };
  }
  return {
    sdk: { id: `node:${version}`, platform: 'node', version, build: null, variant: null, sourceUrl, readAt, etag: null, contentSha256 },
    symbols,
    skipped,
  };
}
