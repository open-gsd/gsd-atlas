/**
 * The measuring of the text that agents read (FOUND-08). It reads plain strings and a small part of Markdown, and says
 * what is too long and where. A finding holds a count or one character, never the text that was read.
 */
import { parse as parseYaml } from 'yaml';

/**
 * The limits a script can measure, from 06-CONTEXT.md D-23, in Atlas's own words. Word choice, the voice of a verb, one
 * instruction in a sentence and the length of a multi-word noun are a reviewer's work: a script would need a dictionary.
 */
export const STE_LIMITS = { instructionWords: 20, sentenceWords: 25, paragraphSentences: 6 } as const;

/** `markdown` has front matter and wraps its lines; `string` is a text of the code, where each line stands by itself. */
export type TextForm = 'markdown' | 'string';

export type SteRule = 'long-instruction' | 'long-sentence' | 'long-paragraph' | 'semicolon' | 'contraction';

export interface Finding {
  /** `line:column`, both from 1, in the NFC form of the text. */
  readonly where: string;
  readonly rule: SteRule;
  /** A count, or the one character that is at fault. */
  readonly found: string;
}

export interface Sentence {
  readonly where: string;
  readonly words: number;
  /** A numbered step, or a list item that starts with a verb in the imperative. */
  readonly instruction: boolean;
}

/**
 * The verbs that a list item of Atlas's text starts with when it tells the reader to act. It is Atlas's own list: an item
 * that starts with another word is measured as other text.
 */
const IMPERATIVES: ReadonlySet<string> = new Set(
  (
    'add allow always answer approve ask avoid build call change check choose cite close commit compare confirm copy ' +
    'correct count create declare delete do don’t edit end fetch fill find finish fix follow get give ignore import ' +
    'include install keep leave let link list load look make mark measure merge move name never open pass pick pin prefer ' +
    'print put quote read record remove rename replace report retry return run save say search see send set show skip ' +
    'split start stop take tell test treat try turn update use verify wait write'
  ).split(' '),
);

/** The units that make one word with the number before them. */
const UNITS = 'B|kB|KB|KiB|MB|MiB|GB|GiB|TB|ms|s|min|h|%|px|Hz|kHz|MHz|GHz|bytes?|seconds?|minutes?|hours?|days?';

/** Where the text of one source line stands in the text of a block. */
interface Part {
  readonly start: number;
  readonly line: number;
  readonly column: number;
}

/** One paragraph, list item or table cell. */
interface Block {
  readonly kind: 'paragraph' | 'step' | 'bullet';
  text: string;
  readonly parts: Part[];
  /** Set for a text that does not stand as it is read, so that each finding in it has this one place. */
  readonly fixed?: Part;
}

const place = ({ parts, fixed }: Block, offset: number): { readonly line: number; readonly column: number } => {
  if (fixed !== undefined) return fixed;
  const part = parts.findLast(({ start }) => start <= offset) ?? (parts[0] as Part);
  return { line: part.line, column: part.column + Math.max(offset - part.start, 0) };
};

/** The number of characters of `text` that `mask` gives for one atom: the same, so that no place moves. */
const atom = (text: string): string => 'X'.repeat(text.length);

/** An atom of a quotation or of parentheses, which keeps the end of a sentence that stands last inside it. */
function closed(match: string, offset: number, whole: string): string {
  const end = match.at(-2) ?? '';
  const after = whole.slice(offset + match.length);
  return /[.!?]/.test(end) && /^(?:\s*$|\s+\p{Lu})/u.test(after) ? `${atom(match.slice(1))}${end}` : atom(match);
}

const CODE_SPAN = /(?<!`)(`+)(?!`)[\s\S]*?[^`]\1(?!`)/g;

/** The prose of a text: what is quoted, code, an address or a slot is one word of no punctuation. */
function prose(text: string): string {
  return text
    .replace(CODE_SPAN, atom)
    .replace(/(!?\[)([^\]]*)(\]\((?:[^()]|\([^()]*\))*\))/g, (_, open: string, label: string, target: string) =>
      `${' '.repeat(open.length)}${label}${' '.repeat(target.length)}`,
    )
    .replace(/\bhttps?:\/\/[^\s<>)\]]*[^\s<>)\].,;:!?'"]/g, atom)
    .replace(/"[^"]*"|“[^”]*”/g, closed)
    .replace(/\{[^{}]*\}/g, atom);
}

/** The words of a prose: text in parentheses and a number with its unit are one each, and no abbreviation ends a sentence. */
function words(text: string): string {
  let result = text;
  for (let before = ''; before !== result; ) {
    before = result;
    result = result.replace(/\([^()]*\)/g, closed);
  }
  return result
    .replace(/\*+|~~/g, (mark) => ' '.repeat(mark.length))
    .replace(new RegExp(`(?<=\\d) (?=(?:${UNITS})(?![\\p{L}\\p{N}]))`, 'gu'), 'X')
    .replace(/\b(?:e\.g|i\.e|vs|cf)\./gi, (abbreviation) => abbreviation.replaceAll('.', 'X'))
    .replace(/\betc\.(?!\s+\p{Lu})/gu, 'etcX');
}

const tokens = (text: string): string[] => text.split(/[\s—–]+/).filter((token) => /[\p{L}\p{N}]/u.test(token));

export function countWords(text: string): number {
  return tokens(words(prose(text.normalize('NFC')))).length;
}

/** The value of the `description` key of the front matter, as one line. */
function descriptionOf(front: readonly string[]): string | undefined {
  try {
    const value = (parseYaml(front.join('\n')) as { readonly description?: unknown } | null)?.description;
    return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : undefined;
  } catch {
    // Front matter that is no YAML is measured as it stands.
    return front.find((line) => line.startsWith('description:'))?.slice('description:'.length).trim();
  }
}

/** The blocks of a text. Headings, code fences, values of a table and front matter but its description are left out. */
function blocksOf(text: string, form: TextForm): Block[] {
  const lines = text.split('\n');
  const blocks: Block[] = [];
  let open: Block | undefined;
  let quoted = false;
  let at = 0;

  const start = (kind: Block['kind'], value: string, line: number, column: number): Block => {
    const block: Block = { kind, text: value, parts: [{ start: 0, line, column }] };
    blocks.push(block);
    return block;
  };

  if (form === 'markdown' && lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    if (end > 0) {
      const front = lines.slice(1, end);
      const description = descriptionOf(front);
      const line = front.findIndex((each) => each.startsWith('description:'));
      // The value may be quoted or folded over lines, so each finding in it stands at its key.
      const key = { start: 0, line: line + 2, column: 1 };
      if (description !== undefined && line >= 0) blocks.push({ kind: 'paragraph', text: description, parts: [key], fixed: key });
      at = end + 1;
    }
  }

  for (; at < lines.length; at += 1) {
    const whole = lines[at] as string;
    const quote = /^\s{0,3}(?:>[ \t]?)+/.exec(whole)?.[0] ?? '';
    if ((quote !== '') !== quoted) open = undefined;
    quoted = quote !== '';
    const line = whole.slice(quote.length);
    // A message is built line by line, so a line of one never goes on in the next.
    if (form === 'string') open = undefined;

    const fence= /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence !== undefined) {
      const closing = new RegExp(`^[\\s>]*${fence[0] as string}{${String(fence.length)},}\\s*$`);
      do at += 1;
      while (at < lines.length && !closing.test(lines[at] as string));
      open = undefined;
      continue;
    }
    if (line.trim() === '' || /^\s{0,3}#{1,6}(?:\s|$)/.test(line) || /^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      open = undefined;
      continue;
    }
    if (/^\s*\|/.test(line)) {
      open = undefined;
      if (/^[\s|:-]+$/.test(line)) continue;
      const bars = line.replace(CODE_SPAN, atom).replace(/\\\|/g, atom);
      let from = bars.indexOf('|') + 1;
      for (const cell of bars.slice(from).split('|')) {
        const value = line.slice(from, from + cell.length);
        const trimmed = value.trim();
        // A value is a few words that end no sentence. Anything longer is prose.
        if (trimmed !== '' && (countWords(trimmed) > 3 || /[.!?]$/.test(trimmed))) {
          start('paragraph', trimmed, at + 1, quote.length + from + value.indexOf(trimmed) + 1);
        }
        from += cell.length + 1;
      }
      continue;
    }

    const item = /^\s*(?:(\d{1,9}[.)])|[-*+])\s+(?:\[[ xX]\]\s+)?/.exec(line);
    const marker = item?.[0] ?? /^\s*/.exec(line)?.[0] ?? '';
    const value = line.slice(marker.length).trimEnd();
    const column = quote.length + marker.length + 1;
    if (item !== null) open = start(item[1] === undefined ? 'bullet' : 'step', value, at + 1, column);
    else if (open === undefined) open = start('paragraph', value, at + 1, column);
    else {
      open.parts.push({ start: open.text.length + 1, line: at + 1, column });
      open.text = `${open.text} ${value}`;
    }
  }
  return blocks;
}

interface Measured {
  readonly line: number;
  readonly column: number;
  readonly words: number;
  readonly instruction: boolean;
}

/** The sentences of a block, from its prose. */
function sentencesIn(block: Block, text: string): Measured[] {
  const measured = words(text);
  const first = (tokens(measured)[0] ?? '').replace(/[^\p{L}’']/gu, '').replace("'", '’').toLowerCase();
  const instruction = block.kind === 'step' || (block.kind === 'bullet' && IMPERATIVES.has(first));
  const ends = [...measured.matchAll(/[.!?…]+["'’”)\]_]*(?=\s|$)/g)].map((match) => match.index + match[0].length);
  const found: Measured[] = [];
  let from = 0;
  for (const to of [...ends, measured.length]) {
    const sentence = measured.slice(from, to);
    const count = tokens(sentence).length;
    if (count > 0) {
      const offset = from + sentence.search(/\S/);
      const { line, column } = place(block, offset);
      found.push({ line, column, words: count, instruction });
    }
    from = to;
  }
  return found;
}

const CONTRACTIONS = [
  /(?<=\p{L})(['’])(?:t|re|ve|ll|m|d)(?![\p{L}\p{N}])/dgiu,
  /(?<![\p{L}\p{N}])(?:it|that|there|here|what|who|where|how|when|he|she|let)(['’])s(?![\p{L}\p{N}])/dgiu,
];

interface Placed {
  readonly line: number;
  readonly column: number;
  readonly rule: SteRule;
  readonly found: string;
}

function measure(text: string, form: TextForm): { readonly sentences: Measured[]; readonly findings: Placed[] } {
  const normal = text.normalize('NFC').replace(/\r\n?/g, '\n');
  const sentences: Measured[] = [];
  const findings: Placed[] = [];
  for (const block of blocksOf(normal, form)) {
    const clean = prose(block.text);
    for (const match of clean.matchAll(/;/g)) findings.push({ ...place(block, match.index), rule: 'semicolon', found: ';' });
    for (const pattern of CONTRACTIONS) {
      for (const match of clean.matchAll(pattern)) {
        const [offset] = match.indices?.[1] as [number, number];
        findings.push({ ...place(block, offset), rule: 'contraction', found: match[1] as string });
      }
    }
    const inBlock = sentencesIn(block, clean);
    sentences.push(...inBlock);
    for (const { line, column, words: count, instruction } of inBlock) {
      const limit = instruction ? STE_LIMITS.instructionWords : STE_LIMITS.sentenceWords;
      if (count > limit) findings.push({ line, column, rule: instruction ? 'long-instruction' : 'long-sentence', found: String(count) });
    }
    const [first] = inBlock;
    if (first !== undefined && inBlock.length > STE_LIMITS.paragraphSentences) {
      findings.push({ line: first.line, column: first.column, rule: 'long-paragraph', found: String(inBlock.length) });
    }
  }
  findings.sort((a, b) => a.line - b.line || a.column - b.column || a.rule.localeCompare(b.rule, 'en'));
  return { sentences, findings };
}

/** Each sentence of a text with its number of words, in the order of the text. */
export function sentencesOf(text: string, { form }: { readonly form: TextForm }): Sentence[] {
  return measure(text, form).sentences.map(({ line, column, words: count, instruction }) => ({
    where: `${String(line)}:${String(column)}`,
    words: count,
    instruction,
  }));
}

/** What of a text is over a limit, in the order of the place. */
export function measureText(text: string, { form }: { readonly form: TextForm }): Finding[] {
  return measure(text, form).findings.map(({ line, column, rule, found }) => ({ where: `${String(line)}:${String(column)}`, rule, found }));
}
