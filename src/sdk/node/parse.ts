/**
 * Node's API data as catalog rows (SDK-01; ADR 33, Proposed): one row for every API of a whole document, or of one page
 * of it, under the key that code imports it by. The document is downloaded, so it is untrusted: its shape is checked,
 * only its own keys are read, a heading that names no plain member gives no row, the walk has a depth limit, and nothing
 * is evaluated.
 *
 * Keys are `node:<module>`, `node:<module>#<Member.path>`, `global#<name>` and `node:process#<name>`. A member no import
 * can reach (an instance member or an event) has a second `#`, which no import produces. What an entry holds below a
 * property or a method has a key below that member's, when code can write it after the member's name.
 *
 * The page of deprecations gives rows to the names that no other page has: the kind `deprecated`, or `removed` for an API
 * that it says was removed. A key that ends with `.new` stands for making an instance of the class before it.
 */
import { createHash } from 'node:crypto';

import type { SdkRecord, SdkSymbolRow } from '../../fact-store/index.ts';
import {
  fileObject,
  GLOBAL_OBJECTS,
  isNoGlobal,
  keysOfObject,
  listedKey,
  MIRRORS,
  objectOfLostPrefix,
  ownerOf,
  pageOf,
  partKey,
  sectionModule,
  staticsOf,
} from './owners.ts';
import { builtinSince, listedReplacement, replacementIn } from './replacement.ts';
import { stabilityMajor } from './stability.ts';

export interface ParseNodeApiOptions {
  /** The Node version the document is of, with or without a leading `v`. */
  readonly version: string;
  /** Where the document is, for citations. */
  readonly sourceUrl: string;
  readonly readAt: string;
}

export type NodeApiError = 'invalid_version' | 'not_a_document' | 'no_apis';

/** The kinds of the rows that the deprecations page alone gives: an API that is deprecated, and one that was removed. */
export const LISTED_KIND = 'deprecated';
export const REMOVED_KIND = 'removed';

export type ParsedNodeApi =
  | {
      readonly sdk: SdkRecord;
      /** Sorted by key, one row each. */
      readonly symbols: readonly SdkSymbolRow[];
      /** The headings that gave no row: options, error codes, prose sections and members without a plain name. */
      readonly skipped: number;
      /**
       * The codes of the deprecations page whose API has no level of its own, so that no row shows them. A row is not
       * changed by them: at most they are advice.
       */
      readonly listed_deprecations: readonly string[];
    }
  | { readonly error: NodeApiError };

const VERSION = /^v?(\d+\.\d+\.\d+)$/;
const MEMBER_NAME = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const EVENT_NAME = /^[A-Za-z0-9_$.:-]+$/;
/** A heading that names an API starts with it, after at most one of these labels. */
const HEADING = /^(?:Class: |Static method: |Event: )?`([^`]+)`/;
/** Node 25 and later head a property with its type, or with what it returns, and give its name in `name`. */
const TYPE_HEADING = /^(?:(?:Type|Returns):\s*)?\{/;
/** A code span that a type follows at once, with no `Type:` between: in a newer line it names an argument. */
const ARGUMENT_HEADING = /^`[^`]*`\s*\{/;
const SUB_LEVEL = /^\.(\d+)\b/;
const SOURCE = /^doc\/api\/([A-Za-z0-9_.-]+)\.md$/;
const MAX_NAME_LENGTH = 200;
const STEM = /^[A-Za-z0-9_.-]{1,200}$/;
const MAX_LINE_LENGTH = 200;
/** How much of a marker's text is read. */
const MAX_TEXT_LENGTH = 4096;
/** A link (its text), a code span (its content), a tag, a character reference, or emphasis (its words). */
const MARKUP =
  /\[(`[^`]*`|[^[\]`]+)\](?:\[[^[\]]*\]|\([^()]*\))|`([^`]*)`|<\/?[A-Za-z][^<>]*>|&(?:#\d+|#x[\dA-Fa-f]+|[A-Za-z]+);|\*+|(?<!\w)_([^_]+)_(?!\w)/g;
const TAG = /<\/?[A-Za-z][^<>]*>/g;
/** A heading of the deprecations page that names one API and nothing else about it. */
const LISTED = /^(DEP\d{4}): `([A-Za-z_$][\w$.:]*)(?:\([\w$,.\s[\]]*\))?`$/;
const REVOKED = /Type:\s*(?:Deprecation revoked|Revoked)/i;
/**
 * A heading that gives rows: code spans, each one name, and at the end nothing or a word that says what the name is. One
 * span that is called a class may be led by `the`. A heading that says anything else is about a way of using an API.
 */
const PLAIN_HEADING = /^DEP\d{4}: (?:the (?=`[^`]+` class$))?(`[^`]+`(?:(?:,? and |, )`[^`]+`)*)( constructor| class)?$/;
/** One name: dotted, with or without empty or named arguments and a `new`, or a module of Node's that is loaded. */
const PLAIN_SPAN = /^(new )?(?:([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)(?:\([\w$,.\s[\]]*\))?|require\('(node:[\w/]+)'\))$/;
/** The paragraph an entry starts with, which says its type. */
const TYPE_LINE = /^\s*<p>Type:([\s\S]*?)<\/p>/;
const MARKED_TYPE = /^(?:Documentation-only|Runtime|Application|Compile-time)\b/;
const REMOVED_TYPE = /^End-of-Life\b/i;
/** A change that removed the whole API. One that says for what it did so removed only a part. */
const END_OF_LIFE = /^End-of-Life(?: deprecation)?\.?$/i;
/** Where the text that says what to do ends. */
const BLOCK = /<(?:ul|ol|pre|table)\b/i;
const CODE_TAG = /<\/?code\b[^<>]*>/g;
const REFERENCE = /&(?:lt|gt|quot|amp|#39);/g;
const REFERRED: Readonly<Record<string, string>> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&amp;': '&', '&#39;': "'" };
/** A heading of the global object's page that is one bare name, which a class's or a call may be said of. */
const GLOBAL_HEADING = /^(Class:? )?`([A-Za-z_$][A-Za-z0-9_$]*)(\([^`]*\))?`$/;
/** A key of a member written straight on a module. */
const DIRECT = /^node:[^#]+#[^#.]+$/;
/**
 * Real keys stay far below this. Nested names are joined into one key, so without a bound the keys of a crafted document
 * grow with its depth for every entry below.
 */
const MAX_KEY_LENGTH = 256;
/**
 * The bounds on the versions of one list and on the names of one heading of the deprecations page. Each name of a heading
 * is given each version of its entry, and each row is copied to the module's other names, so without them a crafted
 * document of a few megabytes fills a gigabyte of catalog. Real lists have four versions and real headings six names.
 */
const MAX_VERSIONS = 32;
const MAX_VERSION_LENGTH = 32;
const MAX_HEADING_NAMES = 16;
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

/**
 * Whether a page's level is one of its parts': Node's generator copies the level of a `miscs` entry to its page when the
 * page has none. Level, sub-level and words must all be that entry's, else the level is the page's own.
 */
function isLifted(page: Entry): boolean {
  const level = stabilityOf(page);
  const words = textOf(page, 'stabilityText');
  if (level === null || words === null) return false;
  return listOf(page, 'miscs').some((value) => {
    const misc = entryOf(value);
    return misc !== undefined && stabilityOf(misc) === level && textOf(misc, 'stabilityText') === words;
  });
}

const byVersion = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true });
const highestFirst = (versions: readonly string[]): readonly string[] => [...new Set(versions)].sort((a, b) => byVersion(b, a)).slice(0, MAX_VERSIONS);

/** One version or a list of them. */
function versionsIn(value: unknown): readonly string[] {
  const listed = Array.isArray(value) ? value.slice(0, MAX_VERSIONS) : [value];
  return highestFirst(listed.flatMap((item) => (typeof item === 'string' && item.length <= MAX_VERSION_LENGTH ? (VERSION.exec(item)?.[1] ?? []) : [])));
}

const metaOf = (entry: Entry): Entry => entryOf(own(entry, 'meta')) ?? {};

/** `meta.added`, `meta.deprecated` or `meta.removed`. */
const versionsOf = (entry: Entry, name: 'added' | 'deprecated' | 'removed'): readonly string[] => versionsIn(own(metaOf(entry), name));

/** Text of the document as one plain line of at most 200 characters, without markup or control characters. */
function plainLine(text: string | null): string | null {
  if (text === null) return null;
  const line = text
    .slice(0, MAX_TEXT_LENGTH)
    .replace(/^\.\d+\s*-\s*/, '')
    .replace(MARKUP, (_, link?: string, code?: string, emphasized?: string) => link ?? code?.replace(TAG, '') ?? emphasized ?? '')
    .replaceAll('`', '')
    .replace(/\s+/g, ' ')
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/ {2,}/g, ' ')
    .trim();
  const characters = [...line];
  if (characters.length > MAX_LINE_LENGTH) return `${characters.slice(0, MAX_LINE_LENGTH - 1).join('')}…`;
  return line === '' ? null : line;
}

const isImportable = (key: string): boolean => key.indexOf('#') === key.lastIndexOf('#');

/** The code span a heading starts with, or undefined when it names no API. */
const headingCode = (entry: Entry): string | undefined => HEADING.exec(textOf(entry, 'textRaw') ?? '')?.[1];

/** The dotted name at the start of a heading's code, or undefined when a part of it is no identifier. */
function dottedName(entry: Entry): readonly string[] | undefined {
  const name = headingCode(entry)?.split(/[(\s=]/, 1)[0] ?? '';
  if (name === '' || name.length > MAX_NAME_LENGTH) return undefined;
  const parts = name.split('.');
  return parts.every((part) => MEMBER_NAME.test(part)) ? parts : undefined;
}

/**
 * The name of a method or a property. A newer line heads a property with its type, or with the word for its argument, and
 * says its name in `name`. A name that is no identifier, such as a symbol's, gives none.
 */
function memberParts(entry: Entry, list: MemberList): readonly string[] | undefined {
  const dotted = dottedName(entry);
  if (list !== 'properties') return dotted;
  const heading = textOf(entry, 'textRaw') ?? '';
  const name = textOf(entry, 'name') ?? '';
  const named = name.length <= MAX_NAME_LENGTH && MEMBER_NAME.test(name);
  if (dotted === undefined) return named && TYPE_HEADING.test(heading) ? [name] : undefined;
  return named && ARGUMENT_HEADING.test(heading) && dotted.at(-1) !== name ? [name] : dotted;
}

function eventName(entry: Entry): string | undefined {
  const name = headingCode(entry)?.replace(/^'(.*)'$/, '$1');
  return name !== undefined && name.length <= MAX_NAME_LENGTH && EVENT_NAME.test(name) ? name : undefined;
}

/** What an entry of the deprecations page says of the APIs its heading names. */
interface Deprecation {
  readonly heading: string;
  readonly names: readonly string[];
  /** It is about making an instance of the class it names. */
  readonly makes: boolean;
  /** The versions that removed the API, or none for one that is only deprecated. */
  readonly removed: readonly string[];
  /** Its text up to the first list, example or table, with code still between backticks. */
  readonly note: string | null;
}

/** The entry, when its heading is plain and it says that the API is deprecated, or in which version it was removed. */
function deprecationOf(entry: Entry): Deprecation | undefined {
  const heading = textOf(entry, 'textRaw') ?? '';
  if (heading.length > MAX_NAME_LENGTH) return undefined;
  const [, spans, word] = PLAIN_HEADING.exec(heading) ?? [];
  if (spans === undefined) return undefined;
  const found = [...spans.matchAll(/`([^`]+)`/g)].map((span) => PLAIN_SPAN.exec(span[1] as string));
  const names = found.flatMap((span) => span?.[2] ?? span?.[3] ?? []);
  if (names.length < found.length || names.length > MAX_HEADING_NAMES) return undefined;

  const text = (textOf(entry, 'desc') ?? '').slice(0, MAX_TEXT_LENGTH);
  const line = TYPE_LINE.exec(text);
  const type = (line?.[1] ?? '').replace(TAG, '').trim();
  let removed: readonly string[] = [];
  if (REMOVED_TYPE.test(type)) {
    const ended = listOf(metaOf(entry), 'changes').flatMap((value) => {
      const change = entryOf(value);
      return change !== undefined && END_OF_LIFE.test(textOf(change, 'description') ?? '') ? [own(change, 'version')] : [];
    });
    removed = versionsIn(ended.flat());
    if (removed.length === 0) return undefined;
  } else if (!MARKED_TYPE.test(type)) return undefined;

  const said = text
    .slice(line?.[0].length)
    .split(BLOCK, 1)[0]
    ?.replace(CODE_TAG, '`')
    .replace(TAG, '')
    // What the bound has cut a tag to.
    .replace(/<[^<>]*$/, '')
    .replace(REFERENCE, (reference) => REFERRED[reference] as string)
    .trim();
  const makes = word === ' constructor' || found.some((span) => span?.[1] !== undefined);
  return { heading, names, makes, removed, note: said === undefined || said === '' ? null : said };
}

interface Context {
  /** The page that documents the entry. */
  readonly stem: string;
  /** What the unimportable keys of this page start with. */
  readonly pageKey: string;
  /** The page's level, or null under a section of the global page whose own level differs from it. */
  readonly pageStability: string | null;
  /** The level of the nearest class, object or section that has one of its own, or null where the page's level holds. */
  readonly held: string | null;
  readonly inClass?: { readonly name: string; readonly key: string };
  /** `inClass` stands below a property: it belongs to what holds it, under no module's or global's name of its own. */
  readonly heldClass?: true;
  /** The object a section of the global page is named after: its bare members are members of that object. */
  readonly object?: string;
  /** The module a section is about, where it is another one than the page's. */
  readonly part?: string;
  /** The property or method whose entry this one stands below. */
  readonly holder?: Holder;
  readonly depth: number;
}

interface Holder {
  /** The last name its heading writes, and all of them. */
  readonly name: string;
  readonly written: string;
  readonly key: string;
  /** It is a method. */
  readonly called: boolean;
}

const pageKeyOf = (stem: string): string => {
  const about = pageOf(stem);
  if ('global' in about) return 'global';
  return `node:${'specifier' in about ? about.specifier : stem}`;
};

type MemberList = 'methods' | 'properties' | 'events' | 'classMethods';
const KINDS: Readonly<Record<MemberList, string>> = { methods: 'method', properties: 'property', events: 'event', classMethods: 'method' };

interface Walked {
  /** Candidate rows by key. A row's note is still the marker's text as written. */
  readonly rows: ReadonlyMap<string, readonly SdkSymbolRow[]>;
  readonly skipped: number;
  /** The importable keys that each name written in a heading stands for. */
  readonly written: ReadonlyMap<string, ReadonlySet<string>>;
  /** What the deprecations page lists. */
  readonly listed: readonly { readonly code: string; readonly name: string }[];
}

/** What a section about another module than its page's says of that module. */
interface SectionModule {
  readonly level: string | null;
  readonly added: readonly string[];
}

/** Every entry of the document, as candidate rows by key. */
function walk(document: Entry, sourceUrl: string): Walked {
  const rows = new Map<string, SdkSymbolRow[]>();
  /**
   * Each module that only the members of another module's page name, such as `<module>/promises`, with the levels of the
   * pages whose level holds for one of those members.
   */
  const derived = new Map<string, Set<string | null>>();
  /** The modules that a section of a page is about. */
  const sections = new Map<string, SectionModule>();
  const written = new Map<string, Set<string>>();
  const listed: { code: string; name: string }[] = [];
  const deprecations: Deprecation[] = [];
  /** The objects of a file that a member was read of. */
  const objects = new Set<string>();
  let skipped = 0;
  const documentStem = stemOf(document);

  const pages = [...listOf(document, 'modules'), ...listOf(document, 'globals'), ...listOf(document, 'miscs')];
  const nameAsStem = (entry: Entry): string | undefined => STEM.exec(textOf(entry, 'name') ?? '')?.[0];
  const stemOfPage = (entry: Entry): string | undefined => stemOf(entry) ?? documentStem ?? nameAsStem(entry);
  /** The modules with a page of their own in this document: a class's heading may name one of them from another page. */
  const modules = new Set(
    pages.flatMap((value) => {
      const entry = entryOf(value);
      const stem = entry === undefined ? undefined : stemOfPage(entry);
      const about = stem === undefined ? undefined : pageOf(stem);
      return about !== undefined && 'specifier' in about ? [about.specifier] : [];
    }),
  );

  function nameModule(specifier: string, context: Context): void {
    const levels = derived.get(specifier) ?? new Set<string | null>();
    if (context.held === null) levels.add(context.pageStability);
    derived.set(specifier, levels);
  }

  /** `named` is false for a bare heading below a member: that name alone does not stand for its API in a note. */
  function add(key: string, kind: string, entry: Entry, context: Pick<Context, 'pageStability' | 'held'>, named = true): boolean {
    if (key.length > MAX_KEY_LENGTH) {
      skipped += 1;
      return false;
    }
    const mine = stabilityOf(entry);
    // The entry's own level, else that of the nearest class, object or section, else its page's.
    const [stability, stabilityFrom]: readonly [string | null, SdkSymbolRow['stabilityFrom']] =
      mine !== null
        ? [mine, 'own']
        : context.held !== null
          ? [context.held, 'class']
          : [context.pageStability, context.pageStability === null ? null : 'page'];
    const row: SdkSymbolRow = {
      key,
      kind,
      declaration: plainLine(textOf(entry, 'textRaw')),
      stability,
      stabilityFrom,
      note: textOf(entry, 'stabilityText')?.slice(0, MAX_TEXT_LENGTH) ?? null,
      replacement: null,
      added: versionsOf(entry, 'added'),
      deprecated: versionsOf(entry, 'deprecated'),
      removed: versionsOf(entry, 'removed'),
      sourceUrl,
      privacyReason: null,
    };
    const known = rows.get(key);
    if (known === undefined) rows.set(key, [row]);
    else known.push(row);

    const name = named && isImportable(key) ? dottedName(entry)?.join('.') : undefined;
    if (name !== undefined) written.set(name, (written.get(name) ?? new Set()).add(key));
    return true;
  }

  function listedEntry(entry: Entry): void {
    const [, code, name] = LISTED.exec(textOf(entry, 'textRaw') ?? '') ?? [];
    if (code !== undefined && name !== undefined && !REVOKED.test(textOf(entry, 'desc') ?? '')) listed.push({ code, name });
    const deprecation = deprecationOf(entry);
    if (deprecation !== undefined) deprecations.push(deprecation);
  }

  /** The key of a name written on a page outside a class, and the module it is imported from. */
  function ownedKey(parts: readonly string[], context: Context, isClass: boolean): { readonly key: string; readonly specifier?: string } {
    const file = isClass || context.object !== undefined ? undefined : fileObject(context.stem, parts);
    if (file !== undefined) {
      objects.add(file.object);
      return { key: file.key };
    }
    const receiver = parts.length > 1 ? (parts[0] as string) : (context.object ?? '');
    const lost = parts.length === 1 && context.object === undefined ? objectOfLostPrefix(context.stem, parts[0] as string) : undefined;
    const path = parts.length > 1 ? parts.slice(1).join('.') : lost === undefined ? (parts[0] as string) : `${lost}.${parts[0] as string}`;
    // The loader's page heads the loader by its own name, which a heading may also write before a member of it.
    const loader = context.stem === 'modules' && parts[0] === 'require';
    let owner = ownerOf(loader ? 'require' : receiver, context.stem);
    if (isClass && 'instance' in owner && modules.has(receiver)) owner = { specifier: receiver };
    const about = pageOf(context.stem);
    // Below a section about another module, what the page's module would own is that module's.
    if (context.part !== undefined && 'specifier' in owner && 'specifier' in about && owner.specifier === about.specifier && owner.path === undefined) {
      owner = { specifier: context.part };
    }
    if ('global' in owner) return { key: `global#${loader ? parts.join('.') : path}` };
    // A section of the global page that is about one object: its members, bare or written on it, are the object's.
    if ('instance' in owner && context.object !== undefined && receiver === context.object) return { key: `global#${receiver}.${path}` };
    if ('instance' in owner) return { key: `${context.pageKey}#${receiver === '' ? context.stem : receiver}#${path}` };
    const inside = owner.path === undefined ? '' : `${owner.path}.`;
    return { key: `node:${owner.specifier}#${inside}${path}`, specifier: owner.specifier };
  }

  function outside(parts: readonly string[], context: Context, isClass = false): string {
    const { key, specifier } = ownedKey(parts, context, isClass);
    if (specifier !== undefined) nameModule(specifier, context);
    return key;
  }

  /** The key of an entry below a member, or undefined where code can write nothing that reaches it. */
  function heldKey(parts: readonly string[], list: MemberList, holder: Holder): string | undefined {
    // The method's own name again heads an overload of it.
    if (holder.called && parts.join('.') === holder.written) return holder.key;
    // An instance method cannot be imported, so what else stands below it is about the values it works with.
    if (holder.called && !isImportable(holder.key)) return undefined;
    // A bare method below a method is one of an object it gives back or takes, not of the function.
    if (parts.length === 1) return holder.called && list === 'methods' ? undefined : `${holder.key}.${parts[0] as string}`;
    // A dotted heading places its API only when it writes the member's name: `options.detached` names an argument.
    const at = parts.lastIndexOf(holder.name, parts.length - 2);
    return at === -1 ? undefined : `${holder.key}.${parts.slice(at + 1).join('.')}`;
  }

  /** `spelt` as the part's own module spells it. That module is one that only its members name. */
  function inPart(spelt: string, context: Context): string {
    const key = partKey(spelt);
    if (key !== spelt) nameModule(key.slice('node:'.length, key.indexOf('#')), context);
    return key;
  }

  /** What stands below a property or a method. Its events are not read. */
  function below(entry: Entry, holder: Holder, context: Context): void {
    const { stem, pageKey, pageStability, part } = context;
    const held = stabilityOf(entry) ?? context.held;
    const inside = { stem, pageKey, pageStability, held, ...(part === undefined ? {} : { part }), depth: context.depth + 1 };
    // A class below a property is what the property holds.
    const classes = holder.called ? [] : listOf(entry, 'classes');
    if (inside.depth > MAX_DEPTH) {
      if (classes.length + listOf(entry, 'methods').length + listOf(entry, 'properties').length > 0) skipped += 1;
      return;
    }
    for (const value of classes) classEntry(value, inside, holder.key);
    for (const list of ['methods', 'properties'] as const) for (const value of listOf(entry, list)) member(value, list, { ...inside, holder });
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
    const parts = entry === undefined || list === 'events' ? undefined : memberParts(entry, list);
    if (entry === undefined || parts === undefined) {
      skipped += 1;
      return;
    }
    let key: string;
    let kind = KINDS[list];
    const { holder } = context;
    if (holder !== undefined) {
      const reached = heldKey(parts, list, holder);
      if (reached === undefined) {
        skipped += 1;
        return;
      }
      key = inPart(reached, context);
      if (!isImportable(key)) kind = `instance-${kind}`;
    } else if (inClass === undefined) {
      key = outside(parts, context);
      if (key.indexOf('#') !== key.lastIndexOf('#')) kind = `instance-${kind}`;
    } else {
      // A member written on the class's own name, or listed as static, is reached through the imported class.
      // The class's name may follow its module's.
      const written = parts.length > 2 && parts[1] === inClass.name ? parts.slice(1) : parts;
      const onClass = written.length > 1 && written[0] === inClass.name;
      const rest = written.length > 1 ? written.slice(1).join('.') : (written[0] as string);
      if (list === 'classMethods' || onClass) {
        key = `${inClass.key}.${rest}`;
        const object = staticsOf(context.stem, inClass.name);
        if (object !== undefined) add(`${object}.${rest}`, kind, entry, { pageStability: null, held: null }, false);
      } else {
        key = `${inClass.key}#${rest}`;
        kind = `instance-${kind}`;
        // The class of an object that code reaches by name. A global takes no level but the entry's own.
        for (const object of keysOfObject(context.stem, inClass.name)) {
          const around = object.startsWith('global#') ? null : (context.held ?? context.pageStability);
          add(`${object}.${rest}`, KINDS[list], entry, { pageStability: null, held: around }, false);
        }
      }
    }
    // What is below a key that is over the bound has a longer one, and is not read.
    if (!add(key, kind, entry, context, holder === undefined || parts.length > 1)) return;
    below(entry, { name: parts.at(-1) as string, written: parts.join('.'), key, called: list !== 'properties' }, context);
  }

  /** `heldBy` is the key of the property that the class stands below. */
  function classEntry(value: unknown, context: Context, heldBy?: string): void {
    const entry = entryOf(value);
    const parts = entry === undefined ? undefined : dottedName(entry);
    if (entry === undefined || parts === undefined) {
      skipped += 1;
      return;
    }
    const key = heldBy === undefined ? outside(parts, context, true) : `${heldBy}#${parts.at(-1) as string}`;
    if (!add(key, 'class', entry, context)) return;
    const inClass = { name: parts.at(-1) as string, key };
    const within = heldBy === undefined ? {} : { heldClass: true as const };
    children(entry, { ...context, ...within, inClass, held: stabilityOf(entry) ?? context.held, depth: context.depth + 1 });
  }

  /** The row of a global that a section of the global page is headed by, and nothing else. */
  function globalHeading(entry: Entry): boolean {
    const [, klass, name, call] = GLOBAL_HEADING.exec(textOf(entry, 'textRaw') ?? '') ?? [];
    if (name === undefined || name.length > MAX_NAME_LENGTH || isNoGlobal(name)) return false;
    const kind = klass !== undefined ? 'class' : call !== undefined ? 'method' : 'property';
    add(`global#${name}`, kind, entry, { pageStability: null, held: null }, false);
    return true;
  }

  function children(container: Entry, context: Context): void {
    if (context.depth > MAX_DEPTH) {
      skipped += 1;
      return;
    }
    for (const list of ['modules', 'miscs', 'globals']) {
      for (const value of listOf(container, list)) {
        const nested = entryOf(value);
        const heads = nested !== undefined && list !== 'modules' && 'global' in pageOf(context.stem) && globalHeading(nested);
        if (!heads) skipped += 1;
        if (nested === undefined) continue;
        if (context.stem === 'deprecations') listedEntry(nested);
        const object = 'global' in pageOf(context.stem) ? /^`([A-Za-z_$][A-Za-z0-9_$]*)`$/.exec(textOf(nested, 'textRaw') ?? '')?.[1] : undefined;
        const level = stabilityOf(nested);
        const differs = level !== null && stabilityMajor(level) !== stabilityMajor(context.pageStability);
        const held = level === null ? context.held : differs ? level : null;
        const part = sectionModule(context.stem, textOf(nested, 'name') ?? '');
        if (part !== undefined) sections.set(part, { level, added: versionsOf(nested, 'added') });
        children(nested, {
          ...context,
          ...(part === undefined ? {} : { part }),
          // The level of a section about a global object is the object's: its members do not take it, nor the page's.
          ...(object === undefined ? { held } : { object, held: null, pageStability: differs ? null : context.pageStability }),
          depth: context.depth + 1,
        });
      }
    }
    const holding = context.heldClass === true ? context.inClass?.key : undefined;
    for (const value of listOf(container, 'classes')) classEntry(value, context, holding);
    for (const list of ['methods', 'properties', 'events'] as const) for (const value of listOf(container, list)) member(value, list, context);
    // Older lines list the loader and the module object among the variables of the module scope. No other is read.
    if (context.stem === 'modules') {
      for (const value of listOf(container, 'vars')) {
        const entry = entryOf(value);
        if (entry === undefined) continue;
        if (dottedName(entry)?.join('.') === 'require') member(value, 'methods', context);
        else if (textOf(entry, 'name') === 'module') children(entry, { ...context, depth: context.depth + 1 });
      }
    }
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
    // What the module's row and the page's entries read as the page.
    const read = isLifted(entry) ? { ...entry, stability: undefined, stabilityText: undefined } : entry;
    if ('specifier' in about && !about.secondary && (type === 'module' || type === 'global')) {
      add(`node:${about.specifier}`, 'module', read, { pageStability: null, held: null });
    } else skipped += 1;
    children(entry, { stem, pageKey: pageKeyOf(stem), pageStability: stabilityOf(read), held: null, depth: 0 });
  }

  // The document's own lists hold members of pages that have no entry there, such as the global object's.
  const loose = (entry: unknown): Context | undefined => {
    const record = entryOf(entry);
    const stem = record === undefined ? undefined : (stemOf(record) ?? documentStem);
    return stem === undefined ? undefined : { stem, pageKey: pageKeyOf(stem), pageStability: null, held: null, depth: 0 };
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

  // A module that a section is about is there, whether or not a member names it.
  for (const specifier of sections.keys()) derived.set(specifier, derived.get(specifier) ?? new Set());
  for (const [specifier, levels] of derived) {
    const section = sections.get(specifier);
    // Pages that do not agree give none.
    const pageStability = section?.level ?? (levels.size === 1 ? ([...levels][0] as string | null) : null);
    const entry = section === undefined ? {} : { meta: { added: section.added } };
    if (!rows.has(`node:${specifier}`)) add(`node:${specifier}`, 'module', entry, { pageStability, held: null });
  }
  // A member is read only where its object is known, so the object has a row, without a level of its own.
  for (const object of objects) if (!rows.has(object)) add(object, 'property', {}, { pageStability: null, held: null });
  addDeprecations(rows, deprecations, { sourceUrl, written, modules });
  mirror(rows, sections);
  shareWithGlobals(rows);
  return { rows, skipped, written, listed };
}

/**
 * A row for each name of the deprecations page that has none, so that a name which another page describes keeps its own.
 * Where two entries give one key, the removal is told.
 */
function addDeprecations(
  rows: Map<string, SdkSymbolRow[]>,
  deprecations: readonly Deprecation[],
  document: { readonly sourceUrl: string; readonly written: Walked['written']; readonly modules: ReadonlySet<string> },
): void {
  const { sourceUrl, written, modules } = document;
  const isClass = (key: string): boolean => rows.get(key)?.some((row) => row.kind === 'class') === true;

  /** The key of making an instance: of the module's class when a global shares it, so that the copy follows. */
  function madeKey(name: string, spelt: string | undefined): string | undefined {
    const found = [...new Set([...(written.get(name) ?? []), ...(spelt === undefined ? [] : [spelt])])].filter(isClass);
    const ofModules = found.filter((key) => key.startsWith('node:'));
    const [made, ...more] = ofModules.length > 0 ? ofModules : found;
    return made === undefined || more.length > 0 ? undefined : `${made}.new`;
  }

  // The order of the page's entries changes no row.
  const told = [...deprecations].sort((a, b) => b.removed.length - a.removed.length || byVersion(a.heading, b.heading));
  for (const { heading, names, makes, removed, note } of told) {
    for (const name of names) {
      const spelt = listedKey(name, (specifier) => modules.has(specifier));
      const key = makes ? madeKey(name, spelt) : spelt;
      if (key === undefined || rows.has(key)) continue;
      const gone = removed.length > 0;
      rows.set(key, [
        {
          key,
          kind: gone ? REMOVED_KIND : LISTED_KIND,
          declaration: plainLine(heading),
          stability: gone ? null : '0',
          stabilityFrom: gone ? null : 'own',
          note,
          replacement: null,
          added: [],
          deprecated: [],
          removed,
          sourceUrl,
          privacyReason: null,
        },
      ]);
    }
  }
}

/**
 * A row of a page's module as a member of the module that a section of the page is about. It is there no earlier than that
 * module, and where the section is experimental a member without a level of its own that says more than stable has the
 * section's, as the level of its page.
 */
function inSection(row: SdkSymbolRow, { level, added }: SectionModule): SdkSymbolRow {
  const first = added.at(-1);
  const since = first === undefined ? row.added : row.added.filter((version) => byVersion(version, first) >= 0);
  const dated = row.added.length > 0 && since.length === 0 ? added : since;
  if (stabilityMajor(level) !== 1 || isMarked(row)) return { ...row, added: dated };
  return { ...row, added: dated, stability: level, stabilityFrom: 'page', note: null };
}

/** The rows of each module under the other names Node gives it. A row that the document has under a name stays. */
function mirror(rows: Map<string, SdkSymbolRow[]>, sections: ReadonlyMap<string, SectionModule>): void {
  for (const { of, as, under, takes, without, section } of MIRRORS) {
    const about = section === true ? sections.get(as) : undefined;
    if (section === true && about === undefined) continue;
    const from = `node:${of}`;
    const to = `node:${as}#${under ?? ''}`;
    const copies: (readonly [string, readonly SdkSymbolRow[]])[] = [];
    for (const [key, candidates] of rows) {
      if (key === from && under === undefined) copies.push([`node:${as}`, candidates]);
      if (!key.startsWith(`${from}#`)) continue;
      const member = key.slice(from.length + 1);
      const first = member.split(/[.#]/, 1)[0] as string;
      // Below a member of `as`, an instance member of the same module would only be there twice.
      if (without?.includes(first) === true || (under !== undefined && !isImportable(key))) continue;
      if (takes?.has(first) !== true) copies.push([`${to}${member}`, candidates]);
      for (const [name, source] of takes ?? []) if (source === first) copies.push([`${to}${name}${member.slice(first.length)}`, candidates]);
    }
    for (const [key, candidates] of copies) {
      if (!rows.has(key)) rows.set(key, candidates.map((row) => ({ ...(about === undefined ? row : inSection(row, about)), key })));
    }
  }
}

/**
 * The members of a module's export as members of the global that is the same object. A level that an entry has from what
 * is around it says nothing of the global. A row that the document has for the global's member stays.
 */
function shareWithGlobals(rows: Map<string, SdkSymbolRow[]>): void {
  for (const [name, exported] of GLOBAL_OBJECTS) {
    if (!rows.has(`global#${name}`)) continue;
    const start = `${exported}.`;
    for (const [key, candidates] of [...rows]) {
      if (!key.startsWith(start)) continue;
      const shared = `global#${name}.${key.slice(start.length)}`;
      if (rows.has(shared)) continue;
      const without = { stability: null, stabilityFrom: null, note: null } as const;
      rows.set(
        shared,
        candidates.map((row) => ({ ...row, key: shared, ...(row.stabilityFrom === 'own' ? {} : without) })),
      );
    }
  }
}

/** Whether an entry, or its class, object or section, marks its API as something other than stable. */
const isMarked = (row: SdkSymbolRow): boolean =>
  (row.stabilityFrom === 'own' || row.stabilityFrom === 'class') && stabilityMajor(row.stability) !== 2;

/**
 * One row of the entries that name one API. The entry that says when it was added decides which page it is of. Entries
 * that remain are overloads or two pages' words, and a marker that not all of them carry does not speak for the API.
 * The one that goes back furthest says since when the API exists.
 */
function merged(candidates: readonly SdkSymbolRow[]): SdkSymbolRow {
  const dated = candidates.filter((row) => row.added.length > 0);
  const pool = dated.length > 0 ? dated : candidates;
  const unmarked = pool.filter((row) => !isMarked(row));
  const chosen = unmarked.find((row) => stabilityMajor(row.stability) === 2) ?? unmarked[0] ?? (pool[0] as SdkSymbolRow);
  const earliest = (versions: readonly string[]): string => versions.at(-1) ?? '';
  const added = pool.map((row) => row.added).reduce((a, b) => (byVersion(earliest(b), earliest(a)) < 0 ? b : a));
  const ofAll = (list: 'deprecated' | 'removed'): readonly string[] =>
    pool.every((row) => row[list].length > 0) ? highestFirst(pool.flatMap((row) => row[list])) : [];
  return { ...chosen, added, deprecated: ofAll('deprecated'), removed: ofAll('removed') };
}

/**
 * An experimental module that says no version of its own came with the first of its members, so that importing it alone
 * is judged by when they came. Another module may be older than its members that say a version.
 */
function dateModules(rows: Map<string, SdkSymbolRow>): void {
  const earliest = (versions: readonly string[]): string => versions.at(-1) as string;
  for (const [key, row] of rows) {
    if (row.kind !== 'module' || row.added.length > 0 || stabilityMajor(row.stability) !== 1) continue;
    const start = `${key}#`;
    let first: readonly string[] = [];
    for (const [other, { added }] of rows) {
      if (added.length === 0 || !other.startsWith(start) || !isImportable(other)) continue;
      // Of two lists that start alike, the longer one names more lines.
      const order = first.length === 0 ? -1 : byVersion(earliest(added), earliest(first));
      if (order < 0 || (order === 0 && added.length > first.length)) first = added;
    }
    rows.set(key, { ...row, added: first });
  }
}

/**
 * The importable key that a name in the document's own words stands for, or undefined. `from` is the key of the entry
 * that says it: a bare name on a module's member means another member of that module. Last, a dotted name that no row of
 * a module stands for may be a member of a global that has a row, or a built-in of JavaScript's own.
 */
function keyFor(name: string, from: string | undefined, rows: ReadonlyMap<string, unknown>, written: Walked['written']): string | undefined {
  if (isImportable(name) && rows.has(name)) return name;
  const sibling = from !== undefined && DIRECT.test(from) && !name.includes('.') ? `${from.slice(0, from.indexOf('#'))}#${name}` : undefined;
  if (sibling !== undefined && rows.has(sibling)) return sibling;
  const keys = written.get(name);
  if (keys !== undefined) return keys.size === 1 ? [...keys][0] : undefined;
  // A heading may leave out its module's name, which code writes all the same.
  const [module, ...rest] = name.split('.');
  const member = `node:${module ?? ''}#${rest.join('.')}`;
  if (rest.length === 0) return undefined;
  if (isImportable(member) && rows.has(member)) return member;
  const global = `global#${name}`;
  return rows.has(global) || builtinSince(global) !== null ? global : undefined;
}

export function parseNodeApi(json: unknown, { version: given, sourceUrl, readAt }: ParseNodeApiOptions): ParsedNodeApi {
  const version = VERSION.exec(given)?.[1];
  if (version === undefined) return { error: 'invalid_version' };
  const document = entryOf(json);
  if (document === undefined) return { error: 'not_a_document' };

  const { rows, skipped, written, listed } = walk(document, sourceUrl);
  if (rows.size === 0) return { error: 'no_apis' };
  const chosen = new Map([...rows.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, candidates]) => [key, merged(candidates)]));
  dateModules(chosen);
  const symbols = [...chosen.values()].map((row): SdkSymbolRow => {
    const other = (name: string): string | undefined => {
      const key = keyFor(name, row.key, chosen, written);
      return key === row.key ? undefined : key;
    };
    const named = row.note === null ? null : replacementIn(row.note, other);
    return { ...row, note: plainLine(row.note), replacement: named ?? listedReplacement(row.key) };
  });
  const unshown = listed.filter(({ name }) => {
    const key = keyFor(name, undefined, chosen, written);
    // A built-in has no row, so the document has nothing to mark.
    return key !== undefined && chosen.has(key) && chosen.get(key)?.stabilityFrom !== 'own';
  });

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
    listed_deprecations: [...new Set(unshown.map(({ code }) => code))].sort(),
  };
}
