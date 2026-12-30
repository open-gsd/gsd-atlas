/**
 * The text search of the alpha back-end: whole words in the files of one snapshot of the index. The files are text of a
 * repository, which is not trusted: words are compared as they are and no pattern is built from them, no more is read
 * than the caps allow, and the answer holds paths and numbers of lines, never a text of a file.
 */
import { breathe } from '../../query/index.ts';
import type { SourceTree } from '../../source-tree/index.ts';
import type { SearchOptions, TextHit, TextHits } from '../types.ts';

export interface SearchDeps {
  readonly tree: Pick<SourceTree, 'readText' | 'hashPaths'>;
  readonly worktree: string;
  /**
   * The files that were tried and left out of the index, each with the hash of the content tried. With that content such
   * a file is not a changed one, and its text is searched like that of any other.
   */
  readonly leftOut?: ReadonlyMap<string, string> | undefined;
}

/** What a name of JavaScript may hold after its first letter. */
const NAME_CHARACTER = /[$\u200c\u200d\p{ID_Continue}]/u;

const inName = (code: number | undefined): boolean => code !== undefined && NAME_CHARACTER.test(String.fromCodePoint(code));

/** The code point that ends before `at`; a letter outside the basic plane takes two places of a string. */
function before(text: string, at: number): number | undefined {
  if (at === 0) return undefined;
  const pair = at >= 2 ? text.codePointAt(at - 2) : undefined;
  return pair !== undefined && pair > 0xffff ? pair : text.codePointAt(at - 1);
}

const HYPHEN = 0x2d;

/**
 * True when `word` stands in `line` with no letter of a name on either side of it. A word with a `/` or a `.` is a path
 * or a part of one: there a hyphen belongs to a name, and a line may write the separator as one or two backslashes.
 */
function holds(line: string, word: string): boolean {
  const asPath = /[./]/.test(word);
  const text = asPath ? line.replace(/\\{1,2}/g, '/') : line;
  const goesOn = (code: number | undefined): boolean => inName(code) || (asPath && code === HYPHEN);
  for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) {
    if (!goesOn(before(text, at)) && !goesOn(text.codePointAt(at + word.length))) return true;
  }
  return false;
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export async function searchSnapshot(deps: SearchDeps, words: readonly string[], options: SearchOptions): Promise<TextHits> {
  const { snapshot, signal } = options;
  const wanted = options.paths === undefined ? undefined : new Set(options.paths);
  const picked = [...snapshot.files.keys()].filter((file) => wanted?.has(file) ?? true).sort(byText);
  const left = deps.leftOut ?? new Map<string, string>();
  const stale = new Set(snapshot.watermark.stalePaths.filter((file) => !left.has(file)));

  const texts = new Map<string, string>();
  let read = 0;
  let bytes = 0;
  let cut = false;
  for (const file of picked) {
    if (stale.has(file)) continue;
    await breathe();
    if (signal?.aborted === true || read >= options.files || bytes >= options.bytes) {
      cut = true;
      break;
    }
    const result = await deps.tree.readText(deps.worktree, file, { maxBytes: options.bytes - bytes });
    read += 1;
    if (result.kind === 'too_large') cut = true;
    if (result.kind !== 'ok') continue;
    bytes += Buffer.byteLength(result.text);
    texts.set(file, result.text);
  }

  // The hashes are asked after the reads, so a file that was written in between differs from the snapshot. Every picked
  // file is asked, also one that was not read: the caller learns of each change.
  const looked = picked.filter((file) => !stale.has(file));
  const now = looked.length === 0 ? new Map<string, string>() : (await deps.tree.hashPaths(deps.worktree, looked)).files;
  const changed = picked.filter((file) => stale.has(file) || now.get(file) !== (left.get(file) ?? snapshot.files.get(file)));

  const other = new Set(changed);
  const asked = words.filter((word) => word !== '').map((word) => ({ word, form: word.normalize('NFC') }));
  const hits: TextHit[] = [];
  for (const [file, text] of texts) {
    if (other.has(file)) continue;
    await breathe();
    // One normal form of Unicode, so a letter that a file writes in two parts is the same letter.
    const lines = text.normalize('NFC').split('\n');
    for (const { word, form } of asked) {
      const at = lines.flatMap((line, index) => (holds(line, form) ? [index + 1] : []));
      if (at.length > 0) hits.push({ path: file, word, lines: at });
    }
  }
  return { hits, changed, cut, watermark: snapshot.watermark };
}
