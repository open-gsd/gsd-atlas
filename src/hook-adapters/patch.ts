/**
 * The reader of a Codex `apply_patch` text: each file it names becomes one described change, in order, for the host to
 * apply to the current file. It takes what Codex 0.180.0 takes and refuses what Codex refuses, so that Atlas never
 * judges a change Codex would not make: a move with no part to change, and two changes of one file, are refused too.
 *
 * The text is untrusted. It is capped, and read once, line by line, with no pattern that can backtrack.
 */
import path from 'node:path';

import type { FileChangeInput } from '../host-client/index.ts';

export const PATCH_MAX_BYTES = 1_048_576;

export type ParsedPatch = { readonly ok: true; readonly changes: readonly FileChangeInput[] } | { readonly ok: false };

type Hunk = NonNullable<FileChangeInput['hunks']>[number];

/** One file of the patch, as it is being read. */
type Section =
  | { readonly kind: 'add'; readonly path: string; readonly lines: string[] }
  | { readonly kind: 'delete'; readonly path: string }
  | { readonly kind: 'update'; readonly path: string; to?: string; readonly hunks: Hunk[] };

const BEGIN = '*** Begin Patch';
const END = '*** End Patch';
const ENVIRONMENT = '*** Environment ID:';
const HEADERS = [
  ['*** Add File: ', 'add'],
  ['*** Delete File: ', 'delete'],
  ['*** Update File: ', 'update'],
] as const;
const MOVE_TO = '*** Move to: ';
const END_OF_FILE = '*** End of File';
const HEREDOC_OPEN: ReadonlySet<string> = new Set(['<<EOF', "<<'EOF'", '<<"EOF"']);

/** What Codex counts as white space, which is not quite what `String.prototype.trim` does. */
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

const withoutReturn = (line: string): string => (line.endsWith('\r') ? line.slice(0, -1) : line);

/** The lines between the begin and end markers, with or without a heredoc around them. */
function bodyOf(text: string): readonly string[] | undefined {
  const lines = trim(text).split('\n').map(withoutReturn);
  const bounded = (each: readonly string[]): boolean => each.length > 1 && trim(each[0] ?? '') === BEGIN && trim(each.at(-1) ?? '') === END;
  if (bounded(lines)) return lines.slice(1, -1);
  if (lines.length < 4 || !HEREDOC_OPEN.has(lines[0] ?? '') || !(lines.at(-1) ?? '').endsWith('EOF')) return undefined;
  const inner = lines.slice(1, -1);
  return bounded(inner) ? inner.slice(1, -1) : undefined;
}

const emptyHunk = (hunk: Hunk): boolean => hunk.before.length === 0 && hunk.after.length === 0;

/** An update has to change something: at least one part, and no part without a line. */
function complete(section: Section | undefined): boolean {
  if (section?.kind !== 'update') return true;
  const last = section.hunks.at(-1);
  return last !== undefined && !emptyHunk(last);
}

function headerOf(line: string): Section | undefined {
  for (const [marker, kind] of HEADERS) {
    if (!line.startsWith(marker)) continue;
    const file = line.slice(marker.length);
    if (kind === 'add') return { kind, path: file, lines: [] };
    return kind === 'delete' ? { kind, path: file } : { kind, path: file, hunks: [] };
  }
  return undefined;
}

/** One line of an update, its header lines apart. False: the line has no place there. */
function updateLine(section: Extract<Section, { kind: 'update' }>, line: string): boolean {
  const marked = trimEnd(line);
  const marksContext = marked === '@@' || marked.startsWith('@@ ');
  let last = section.hunks.at(-1);
  // After the end of the file only empty lines and the next part may come.
  if (last?.at_end === true && !marksContext) return marked === '';
  if (last === undefined && section.to === undefined && marked.startsWith(MOVE_TO)) {
    section.to = marked.slice(MOVE_TO.length);
    return true;
  }
  if (marksContext) {
    if (last !== undefined && emptyHunk(last)) return false;
    section.hunks.push({ ...(marked === '@@' ? {} : { context: marked.slice(3) }), before: [], after: [] });
    return true;
  }
  if (marked === END_OF_FILE) {
    if (last === undefined) return true;
    if (emptyHunk(last)) return false;
    last.at_end = true;
    return true;
  }
  const prefix = line === '' ? ' ' : line.charAt(0);
  if (prefix !== ' ' && prefix !== '+' && prefix !== '-') return false;
  if (last === undefined) {
    last = { before: [], after: [] };
    section.hunks.push(last);
  }
  if (prefix !== '+') last.before.push(line.slice(1));
  if (prefix !== '-') last.after.push(line.slice(1));
  return true;
}

/** The files of a patch body, or undefined when a line of it has no place. */
function sectionsOf(body: readonly string[]): readonly Section[] | undefined {
  const sections: Section[] = [];
  let environment = false;
  for (const raw of body) {
    const line = withoutReturn(raw);
    const current = sections.at(-1);
    // Inside an update a marker must start the line: with a space before it, it is a line of the file.
    const marker = current?.kind === 'update' ? trimEnd(line) : trim(line);
    if (current === undefined && marker.startsWith(ENVIRONMENT)) {
      if (environment || trim(marker.slice(ENVIRONMENT.length)) === '') return undefined;
      environment = true;
      continue;
    }
    // The end marker of the patch is not part of the body, so this one is followed by more.
    if (marker === END) return undefined;
    const next = headerOf(marker);
    if (next !== undefined) {
      if (!complete(current)) return undefined;
      sections.push(next);
    } else if (current?.kind === 'add' && line.startsWith('+')) {
      current.lines.push(line.slice(1));
    } else if (current?.kind !== 'update' || !updateLine(current, line)) {
      return undefined;
    }
  }
  return complete(sections.at(-1)) ? sections : undefined;
}

function changeOf(section: Section): FileChangeInput {
  if (section.kind === 'add') return { path: section.path, operation: 'write', content: section.lines.map((line) => `${line}\n`).join('') };
  if (section.kind === 'delete') return { path: section.path, operation: 'delete' };
  const { path: file, to, hunks } = section;
  return to === undefined ? { path: file, operation: 'edit', hunks } : { path: file, operation: 'move', to, hunks };
}

/** How many files of a refused patch are named, and the longest name. */
const NAMED_MAX = 100;
const NAME_MAX_CHARS = 4096;

/**
 * The files a patch names, for one that `parsePatch` refuses, so that it can be told as a change that was not checked.
 * Codex may still apply it: the size cap is Atlas's own. Empty: the text is no patch, or names no file.
 */
export function patchPaths(text: string): readonly string[] {
  if (!text.includes(BEGIN) || !text.includes(END)) return [];
  const markers = [...HEADERS.map(([marker]) => marker), MOVE_TO];
  const named = new Set<string>();
  for (let start = 0; start < text.length && named.size < NAMED_MAX; ) {
    const feed = text.indexOf('\n', start);
    const end = feed === -1 ? text.length : feed;
    // A marker is looked for before the line is cut out, so a long line of content costs nothing.
    const marker = markers.find((each) => text.startsWith(each, start));
    if (marker !== undefined && end - start - marker.length <= NAME_MAX_CHARS) {
      const file = trimEnd(text.slice(start + marker.length, end));
      if (file !== '') named.add(file);
    }
    start = end + 1;
  }
  return [...named];
}

/** The changes a patch text describes, or `ok: false` for a text that is no patch Codex would apply. */
export function parsePatch(text: string): ParsedPatch {
  // A character is at least one byte, so a long text is refused without being measured.
  if (text.length > PATCH_MAX_BYTES || Buffer.byteLength(text) > PATCH_MAX_BYTES) return { ok: false };
  const body = bodyOf(text);
  const sections = body === undefined ? undefined : sectionsOf(body);
  if (sections === undefined || sections.length === 0) return { ok: false };
  const files = new Set(sections.map((section) => path.posix.normalize(section.path)));
  return files.size === sections.length ? { ok: true, changes: sections.map(changeOf) } : { ok: false };
}
