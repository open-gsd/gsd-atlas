/**
 * The replacement a deprecation or experimental note names (D-05). It is named only when the note says to use a code
 * span that stands for a known API, or when it uses one of Atlas's own aliases. Prose that names nothing gives none, so
 * that no API is recommended on a guess. A JavaScript built-in that a note names counts as known when it is in the closed
 * table below (D-53).
 */

/** Words that stand for one API although they are not its name. */
export interface ReplacementAlias {
  readonly phrase: string;
  readonly key: string;
  readonly reason: string;
}

export const REPLACEMENT_ALIASES: readonly ReplacementAlias[] = [
  {
    phrase: 'WHATWG URL',
    key: 'global#URL',
    reason: 'A note that points at this web standard names no symbol; code reaches it in Node through the global URL class.',
  },
];

/**
 * The built-ins of JavaScript that the deprecation notes of Node 18 to 26 name, and the Node version since which each is
 * there: from the start for `Array.isArray`, 4.0.0 for `Object.assign` and 24.0.0 for `Error.isError`. The table is
 * closed; a new name is a new entry and a new parser version.
 */
const JAVASCRIPT_BUILTINS: ReadonlyMap<string, string> = new Map([
  ['global#Array.isArray', '0.1.14'],
  ['global#Object.assign', '4.0.0'],
  ['global#Error.isError', '24.0.0'],
]);

/** Since which Node version the built-in of `key` is there, or null for every other key. */
export const builtinSince = (key: string): string | null => JAVASCRIPT_BUILTINS.get(key) ?? null;

/**
 * What to use instead where a note offers its ways in a list, which is not read. For making a `Buffer` it offers one that
 * takes data and one that takes a size. Atlas names `Buffer.from`: it refuses a number, so a call that meant a size fails
 * at once and is never read as something else.
 */
const LISTED_REPLACEMENTS: ReadonlyMap<string, string> = new Map([
  ['node:buffer#Buffer.new', 'global#Buffer.from'],
  ['global#Buffer.new', 'global#Buffer.from'],
]);

export const listedReplacement = (key: string): string | null => LISTED_REPLACEMENTS.get(key) ?? null;

/** The start of a sentence or clause, so that "do not use" and "use of" are not read as advice to use. */
const LEAD = String.raw`(?:^|[.:;!,]\s+)(?:please\s+)?`;
/** What may stand between a cue and the name, shared with the reader of declarations (typescript/deprecated.ts). */
export const WORDS = String.raw`(?:(?:the|a|an|new|static|asynchronous|synchronous|publicly documented)\s+)*(?:(?:method|function|property|class)\s+)?`;
const SPAN = '`([^`]+)`';
const CUES: readonly RegExp[] = [
  new RegExp(String.raw`${LEAD}(?:use|prefer)\s+${WORDS}${SPAN}`, 'gi'),
  new RegExp(String.raw`\b(?:replaced (?:by|with)|renamed to|in favou?r of)\s+${WORDS}${SPAN}`, 'gi'),
  new RegExp(String.raw`${LEAD}check\s+${WORDS}${SPAN}\s+instead`, 'gi'),
];
/** A link whose text is a code span, in either Markdown form. */
const LINKED_SPAN = /\[(`[^`]*`)\](?:\[[^[\]]*\]|\([^()]*\))/g;

/**
 * The key `note` names as the thing to use instead, or null. `isKnown` gives the key that a name in a code span stands
 * for, or undefined when it stands for nothing that can be recommended.
 */
export function replacementIn(note: string, isKnown: (name: string) => string | undefined): string | null {
  const text = note.replace(LINKED_SPAN, '$1');
  const named = CUES.flatMap((cue) => [...text.matchAll(cue)]).sort((a, b) => a.index - b.index);
  for (const match of named) {
    // A span may hold a call, `new name(arguments)`, or name a member by its dot alone, `.name()`.
    const name = (match[1] as string).replace(/^(?:new\s+)?\.?/, '').split(/[(\s]/, 1)[0] as string;
    const key = isKnown(name);
    if (key !== undefined) return key;
  }
  const alias = REPLACEMENT_ALIASES.find(({ phrase }) => new RegExp(String.raw`${LEAD}(?:use|prefer)\s+(?:the\s+)?${phrase}\b`, 'i').test(text));
  return alias?.key ?? null;
}
