/**
 * One page of Node's API data as catalog rows (SDK-01; ADR 33, Proposed). The document is downloaded, so it is untrusted:
 * its shape is checked, only its own keys are read, a name that is not an identifier is left out, and nothing is
 * evaluated. Only a page's modules and their methods are read so far.
 */
import { createHash } from 'node:crypto';

import type { SdkRecord, SdkSymbolRow } from '../../fact-store/index.ts';

export interface ParseNodeApiOptions {
  /** The Node version the document is of, with or without a leading `v`. */
  readonly version: string;
  /** Where the document is, for citations. */
  readonly sourceUrl: string;
  readonly readAt: string;
}

export type NodeApiError = 'invalid_version' | 'not_a_document' | 'not_a_module_page';

export type ParsedNodeApi = { readonly sdk: SdkRecord; readonly symbols: readonly SdkSymbolRow[] } | { readonly error: NodeApiError };

const VERSION = /^v?(\d+\.\d+\.\d+)$/;
const MODULE_NAME = /^[A-Za-z][A-Za-z0-9_]*(?:\/[A-Za-z0-9_]+)*$/;
const MEMBER_NAME = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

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

/** Stability levels run from 0 to 3, with sub-levels such as 1.1. */
function stabilityOf(entry: Entry): string | null {
  const value = own(entry, 'stability');
  return typeof value === 'number' && value >= 0 && value <= 3 ? String(value) : null;
}

/** `meta.added`, which is one version or a list of them. */
function addedOf(entry: Entry): readonly string[] {
  const meta = entryOf(own(entry, 'meta'));
  if (meta === undefined) return [];
  const added = own(meta, 'added');
  return (Array.isArray(added) ? added : [added]).flatMap((value) => (typeof value === 'string' ? (VERSION.exec(value)?.[1] ?? []) : []));
}

function rowOf(
  entry: Entry,
  key: string,
  kind: string,
  page: { readonly stability: string | null; readonly sourceUrl: string },
): SdkSymbolRow {
  const mine = stabilityOf(entry);
  return {
    key,
    kind,
    declaration: textOf(entry, 'textRaw'),
    stability: mine ?? page.stability,
    stabilityFrom: mine !== null ? 'own' : page.stability === null ? null : 'page',
    note: textOf(entry, 'stabilityText'),
    replacement: null,
    added: addedOf(entry),
    deprecated: [],
    removed: [],
    sourceUrl: page.sourceUrl,
    privacyReason: null,
  };
}

export function parseNodeApi(json: unknown, { version: given, sourceUrl, readAt }: ParseNodeApiOptions): ParsedNodeApi {
  const version = VERSION.exec(given)?.[1];
  if (version === undefined) return { error: 'invalid_version' };
  const document = entryOf(json);
  if (document === undefined) return { error: 'not_a_document' };
  if (own(document, 'type') !== 'module') return { error: 'not_a_module_page' };

  const symbols: SdkSymbolRow[] = [];
  for (const value of listOf(document, 'modules')) {
    const module = entryOf(value);
    const name = module === undefined ? null : textOf(module, 'name');
    if (module === undefined || name === null || !MODULE_NAME.test(name) || own(module, 'type') !== 'module') continue;
    const page = { stability: stabilityOf(module), sourceUrl };
    symbols.push(rowOf(module, `node:${name}`, 'module', { stability: null, sourceUrl }));
    for (const listed of listOf(module, 'methods')) {
      const method = entryOf(listed);
      const member = method === undefined ? null : textOf(method, 'name');
      if (method === undefined || member === null || !MEMBER_NAME.test(member)) continue;
      symbols.push(rowOf(method, `node:${name}#${member}`, 'method', page));
    }
  }
  if (symbols.length === 0) return { error: 'not_a_module_page' };

  return {
    sdk: {
      id: `node:${version}`,
      platform: 'node',
      version,
      build: null,
      variant: null,
      sourceUrl,
      readAt,
      etag: null,
      // The hash of the parsed document; a caller that has the downloaded bytes puts theirs in its place.
      contentSha256: createHash('sha256').update(JSON.stringify(document)).digest('hex'),
    },
    symbols,
  };
}
