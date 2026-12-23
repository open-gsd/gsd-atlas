/**
 * The file a described change would leave behind, so that a rule is judged on the whole file (GUIDE-05). A text edit is
 * applied as the editing tools apply one. A patch part is matched as Codex 0.180.0 matches one: exactly, then ignoring
 * white space at the end of lines, then at both ends, then with typographic quotes, dashes and spaces read as plain ones.
 * A change that does not fit the file is not worked out: the agent's own tool fails on it.
 *
 * The texts are untrusted. Nothing here throws, builds a pattern from them, or works on them without a limit.
 */
import type { FileChangeInput } from '../guide/index.ts';

export type AppliedChange =
  | { readonly ok: true; readonly path: string; readonly after: string | null; readonly moved_from?: string }
  | { readonly ok: false; readonly reason: 'no_match' | 'ambiguous' | 'not_applicable' };

type Refusal = Extract<AppliedChange, { ok: false }>;
type Edit = NonNullable<FileChangeInput['edits']>[number];
type Hunk = NonNullable<FileChangeInput['hunks']>[number];

const NO_MATCH: Refusal = { ok: false, reason: 'no_match' };
const AMBIGUOUS: Refusal = { ok: false, reason: 'ambiguous' };
const NOT_APPLICABLE: Refusal = { ok: false, reason: 'not_applicable' };

/** How much longer than the file a result of edits may be, in characters. */
const GROWTH_MAX = 16 * 1024 * 1024;
/** How many characters one list of edits may search through, counting the file once for each edit. */
const SEARCHED_MAX = 256 * 1024 * 1024;
/** How many lines the parts of one patch may be compared with. */
const COMPARISONS_MAX = 10_000_000;

const crlf = (value: string): string => value.replaceAll('\r\n', '\n').replaceAll('\n', '\r\n');

function firstEnding(value: string): string {
  const feed = value.indexOf('\n');
  return feed > 0 && value.charAt(feed - 1) === '\r' ? '\r\n' : '\n';
}

/**
 * The edits in order, each on the result of the one before. In a file with Windows line endings the texts are tried with
 * those first, as the editing tools read such a file with plain line feeds and write it back as it was.
 */
function applyEdits(current: string, edits: readonly Edit[]): string | Refusal {
  const windows = firstEnding(current) === '\r\n';
  const limit = current.length + GROWTH_MAX;
  let text = current;
  let searched = 0;
  for (const edit of edits) {
    searched += text.length + 1;
    if (searched > SEARCHED_MAX) return NOT_APPLICABLE;
    const converted = windows ? crlf(edit.old_text) : edit.old_text;
    const asWindows = windows && text.includes(converted);
    const old = asWindows ? converted : edit.old_text;
    const replacement = asWindows ? crlf(edit.new_text) : edit.new_text;
    const first = text.indexOf(old);
    if (first === -1) return NO_MATCH;
    const growth = replacement.length - old.length;
    // Slices and joins, never `replace`, so that `$&` and its relatives in a new text stay text.
    if (edit.replace_all === true) {
      const parts = text.split(old);
      if (text.length + growth * (parts.length - 1) > limit) return NOT_APPLICABLE;
      text = parts.join(replacement);
    } else {
      if (text.includes(old, first + old.length)) return AMBIGUOUS;
      if (text.length + growth > limit) return NOT_APPLICABLE;
      text = text.slice(0, first) + replacement + text.slice(first + old.length);
    }
  }
  return text;
}

/** White space as Codex counts it, which leaves the byte order mark in a line. */
function isSpace(code: number): boolean {
  if (code <= 0x20) return code === 0x20 || (code >= 0x09 && code <= 0x0d);
  if (code < 0x85) return false;
  return (
    code === 0x85 || code === 0xa0 || code === 0x1680 || (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 || code === 0x2029 || code === 0x202f || code === 0x205f || code === 0x3000
  );
}

function trimEnd(value: string): string {
  let end = value.length;
  while (end > 0 && isSpace(value.charCodeAt(end - 1))) end -= 1;
  return value.slice(0, end);
}

function trim(value: string): string {
  const cut = trimEnd(value);
  let start = 0;
  while (start < cut.length && isSpace(cut.charCodeAt(start))) start += 1;
  return cut.slice(start);
}

const plain = (value: string): string =>
  trim(value)
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u2018-\u201b]/g, "'")
    .replace(/[\u201c-\u201f]/g, '"')
    .replace(/[\u00a0\u2002-\u200a\u202f\u205f\u3000]/g, ' ');

/** The ways two lines are compared, strictest first. */
const FORMS: readonly ((line: string) => string)[] = [(line) => line, trimEnd, trim, plain];

const NOT_FOUND = -1;
/** The comparisons ran out, so it is not known where the lines are. */
const GAVE_UP = -2;

/** Where `wanted` first occurs in the lines at or after `from`; with `atEnd`, only at the end of them. */
type Seek = (wanted: readonly string[], from: number, atEnd: boolean) => number;

function seeker(lines: readonly string[]): Seek {
  const forms = FORMS.map((form) => ({ form, seen: new Array<string | undefined>(lines.length) }));
  let comparisons = 0;
  return (wanted, from, atEnd) => {
    if (wanted.length === 0) return from;
    const last = lines.length - wanted.length;
    const start = atEnd ? Math.max(last, from) : from;
    for (const { form, seen } of forms) {
      if (start > last) break;
      const sought = wanted.map(form);
      for (let at = start; at <= last; at += 1) {
        let same = 0;
        while (same < sought.length) {
          comparisons += 1;
          if (comparisons > COMPARISONS_MAX) return GAVE_UP;
          if ((seen[at + same] ??= form(lines[at + same] ?? '')) !== sought[same]) break;
          same += 1;
        }
        if (same === sought.length) return at;
      }
    }
    return NOT_FOUND;
  };
}

interface Line {
  readonly text: string;
  /** Empty for a last line that has no ending. */
  readonly end: string;
}

function linesOf(value: string): Line[] {
  const parts = value.split(/(\r\n|\r|\n)/);
  const lines: Line[] = [];
  for (let at = 0; at < parts.length; at += 2) lines.push({ text: parts[at] ?? '', end: parts[at + 1] ?? '' });
  // What follows the last ending is a line only when it holds something.
  if (lines.at(-1)?.text === '' && lines.at(-1)?.end === '') lines.pop();
  return lines;
}

interface Replacement {
  readonly start: number;
  /** The old lines of the part, as the patch has them. They stand where the file's lines from `start` were matched. */
  readonly before: readonly string[];
  readonly after: readonly string[];
}

/**
 * The new lines of one replacement. A line the part leaves alone is taken from the file, with its own white space and
 * ending, and not from the patch, which may have matched it loosely.
 */
function newLines(lines: readonly Line[], { start, before, after }: Replacement, ending: string): Line[] {
  const places = new Map<string, { readonly at: number[]; next: number }>();
  before.forEach((text, at) => {
    const known = places.get(text);
    if (known === undefined) places.set(text, { at: [at], next: 0 });
    else known.at.push(at);
  });
  // The lines are taken in order, so a place that is passed is never looked at again.
  let from = 0;
  return after.map((text) => {
    const known = places.get(text);
    while (known !== undefined && (known.at[known.next] ?? from) < from) known.next += 1;
    const at = known?.at[known.next];
    const kept = at === undefined ? undefined : lines[start + at];
    if (at !== undefined) from = at + 1;
    return kept ?? { text, end: ending };
  });
}

function applyHunks(current: string, hunks: readonly Hunk[]): string | Refusal {
  const lines = linesOf(current);
  const seek = seeker(lines.map((line) => line.text));
  const ending = lines.find((line) => line.end !== '')?.end ?? '\n';
  const replacements: Replacement[] = [];
  const refusal = (found: number): Refusal => (found === GAVE_UP ? NOT_APPLICABLE : NO_MATCH);
  let from = 0;
  for (const hunk of hunks) {
    if (hunk.context !== undefined) {
      const found = seek([hunk.context], from, false);
      if (found < 0) return refusal(found);
      from = found + 1;
    }
    let { before, after } = hunk;
    if (before.length === 0) {
      replacements.push({ start: lines.length, before, after });
      continue;
    }
    const atEnd = hunk.at_end === true;
    let found = seek(before, from, atEnd);
    // An empty last line stands for the end of the file, which is no line of it.
    if (found === NOT_FOUND && before.at(-1) === '') {
      before = before.slice(0, -1);
      if (after.at(-1) === '') after = after.slice(0, -1);
      found = seek(before, from, atEnd);
    }
    if (found < 0) return refusal(found);
    replacements.push({ start: found, before, after });
    from = found + before.length;
  }
  // Lines added with no old lines go to the end, wherever their part stands in the patch.
  replacements.sort((a, b) => a.start - b.start);
  let result = '';
  let done = 0;
  const write = (line: Line): void => {
    // As Codex does, every line of the result is ended.
    result += line.text + (line.end === '' ? ending : line.end);
  };
  for (const replacement of replacements) {
    lines.slice(done, replacement.start).forEach(write);
    newLines(lines, replacement, ending).forEach(write);
    done = replacement.start + replacement.before.length;
  }
  lines.slice(done).forEach(write);
  return result;
}

/** The new text of an `edit` or a `move`, which carries text edits or patch parts, never both. */
function changed(current: string, { edits = [], hunks = [] }: FileChangeInput): string | Refusal {
  if (edits.length > 0 && hunks.length > 0) return NOT_APPLICABLE;
  if (hunks.length > 0) return applyHunks(current, hunks);
  return edits.length > 0 ? applyEdits(current, edits) : current;
}

/**
 * What `change` would leave of `current`, the file at `change.path` as it stands, or null when there is none. For a
 * `move`, `path` is the new path and `moved_from` the old one. `after` is null for a file that would be gone.
 */
export function applyChange(current: string | null, change: FileChangeInput): AppliedChange {
  const { path, operation, to, content } = change;
  const describesText = change.edits !== undefined || change.hunks !== undefined;
  if (operation === 'write') return content === undefined || describesText ? NOT_APPLICABLE : { ok: true, path, after: content };
  if (current === null) return NOT_APPLICABLE;
  if (operation === 'delete') return describesText ? NOT_APPLICABLE : { ok: true, path, after: null };
  if (operation === 'edit' && (change.edits?.length ?? 0) + (change.hunks?.length ?? 0) === 0) return NOT_APPLICABLE;
  if (operation === 'move' && to === undefined) return NOT_APPLICABLE;
  const after = changed(current, change);
  if (typeof after !== 'string') return after;
  return operation === 'move' && to !== undefined ? { ok: true, path: to, after, moved_from: path } : { ok: true, path, after };
}
