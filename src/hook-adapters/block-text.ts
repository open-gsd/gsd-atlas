/**
 * The one text of a block, for every agent host (D-19, D-27, D-30, D-31, D-46). Each break gives the approved way, then
 * the rule, then the facts with their sources. A text over the host's limit is cut after a whole break and says how many
 * are left. A value of a verdict is untrusted: each is kept on its line, behind words of Atlas's own, so none can pose as
 * a line of Atlas's.
 */
import { takesException } from '../host-client/index.ts';
import type { Verdict } from '../host-client/index.ts';

type Block = Exclude<Verdict, { kind: 'proceed' }>;
type Break = NonNullable<Block['more_breaks']>[number];

export interface BlockTextOptions {
  /** The most characters of the text, as the agent host takes it. */
  readonly maxChars: number;
}

const CUT = ' [cut]';
/** The most characters of one value, so that no single one pushes the rest out. */
const VALUE_MAX_CHARS = 2000;

/** Atlas's own words of a block. Each `{name}` is a place for a value. */
export const BLOCK_WORDS = {
  stopped: 'Atlas stopped this change.',
  held: 'Atlas stopped this change. A person must make a decision.',
  alreadyWritten: 'This change is in the file. Correct it there. Atlas does not change files or remove changes.',
  approvedWay: 'Approved way: {way}',
  example: 'Example: {example}',
  exampleAbove: 'Example:',
  rule: 'Rule: {title} ({id}, {source})',
  where: 'Where: {where}',
  facts: 'Facts:',
  fact: '- {statement} ({from})',
  from: { source: 'source: {source}', read: 'read {day}', version: 'version {version}', verified: '`verified_by` {name}' },
  verifiedBy: '`verified_by`: {name}.',
  status: '`status`: {status}.',
  break: 'Break {at} of {total}:',
  leftOne: 'Atlas does not show 1 more break. To see it, run `gsd-atlas ask check`.',
  leftMany: 'Atlas does not show {count} more breaks. To see them, run `gsd-atlas ask check`.',
  exception: 'For an exception{which}, write a draft {where}. In it, write your name as `generated.by: agent:<name>`.',
  which: ' to break {at}',
  draftAt: 'at {path}',
  draftIn: 'in {folder}',
  command: 'A person can make an exception with this command:',
} as const;

/** Where drafts go, when the verdict names no path. */
const DRAFTS = 'okf/atlas/drafts/exceptions/';

/** `template` with each `{name}` it holds replaced once. A value is never read for slots of its own. */
const fill = (template: string, slots: Readonly<Record<string, string | number>>): string =>
  template.replace(/\{(\w+)\}/g, (slot, name: string) => String(slots[name] ?? slot));

/** At most `max` characters, ending with the marker when cut, and never between the halves of a surrogate pair. */
export function cut(value: string, max: number): string {
  if (value.length <= max) return value;
  if (max < CUT.length) return '';
  let end = max - CUT.length;
  const last = value.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return value.slice(0, end) + CUT;
}

const clean = (value: string): string => value.replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, ' ');
const oneLine = (value: string): string => cut(clean(value), VALUE_MAX_CHARS);

/** An example of more lines than one is indented, so that no line of it reads as one of Atlas's. */
function exampleLines(example: string | undefined): string[] {
  if (example === undefined) return [];
  const [first = '', ...more] = example.trimEnd().split(/\r\n|[\r\n\u2028\u2029]/).map(clean);
  if (more.length === 0) return [fill(BLOCK_WORDS.example, { example: cut(first, VALUE_MAX_CHARS) })];
  return [BLOCK_WORDS.exampleAbove, ...cut([first, ...more].map((line) => `  ${line}`).join('\n'), VALUE_MAX_CHARS).split('\n')];
}

function factLine({ statement, citation }: Break['facts'][number]): string {
  const { source, url, read_at, read_at_version, verified_by } = citation;
  const words = BLOCK_WORDS.from;
  const from = [
    `${fill(words.source, { source: oneLine(source) })}${url === undefined || url === source ? '' : `, ${oneLine(url)}`}`,
    ...(read_at === undefined ? [] : [fill(words.read, { day: oneLine(read_at) })]),
    ...(read_at_version === undefined ? [] : [fill(words.version, { version: oneLine(read_at_version) })]),
    ...(verified_by === undefined ? [] : [fill(words.verified, { name: oneLine(verified_by) })]),
  ];
  return fill(BLOCK_WORDS.fact, { statement: oneLine(statement), from: from.join(', ') });
}

/** One break in three parts, so that a cut can fall inside the facts and leave what stands around them. */
function parts({ rule, approved_way, facts, path, key }: Break): { readonly lead: string[]; readonly facts: string[]; readonly trail: string[] } {
  const where = [...(path === undefined ? [] : [oneLine(path)]), ...(key === undefined ? [] : [path === undefined ? oneLine(key) : `(${oneLine(key)})`])];
  const verified = [
    ...(rule.verified_by === undefined ? [] : [fill(BLOCK_WORDS.verifiedBy, { name: oneLine(rule.verified_by) })]),
    ...(rule.status === undefined ? [] : [fill(BLOCK_WORDS.status, { status: rule.status })]),
  ];
  return {
    lead: [
      fill(BLOCK_WORDS.approvedWay, { way: oneLine(approved_way.text) }),
      ...exampleLines(approved_way.example),
      fill(BLOCK_WORDS.rule, { title: oneLine(rule.title), id: oneLine(rule.id), source: oneLine(rule.source) }),
      ...(where.length === 0 ? [] : [fill(BLOCK_WORDS.where, { where: where.join(' ') })]),
      BLOCK_WORDS.facts,
    ],
    facts: facts.map(factLine),
    trail: verified.length === 0 ? [] : [verified.join(' ')],
  };
}

/** What comes before the breaks. An escalation says first what to do (D-19). */
function head(verdict: Block): string[] {
  const already = verdict.already_written === true ? [BLOCK_WORDS.alreadyWritten] : [];
  if (verdict.kind === 'escalate') {
    const { escalation } = verdict;
    return [...already, escalation === undefined ? BLOCK_WORDS.held : oneLine(escalation.instruction)];
  }
  return already.length > 0 ? already : [BLOCK_WORDS.stopped];
}

/** How to ask for an exception, for the first shown break that takes one. Nothing when none does. */
function exceptionLines(verdict: Block, breaks: readonly Break[], total: number): string[] {
  const at = breaks.findIndex(({ rule }) => takesException(rule));
  if (at === -1) return [];
  // The verdict's draft is the first break's. That of another break is not named.
  const draft = at === 0 ? verdict.draft_path : undefined;
  const which = total === 1 || (at === 0 && draft === undefined) ? '' : fill(BLOCK_WORDS.which, { at: at + 1 });
  const where = draft === undefined ? fill(BLOCK_WORDS.draftIn, { folder: DRAFTS }) : fill(BLOCK_WORDS.draftAt, { path: oneLine(draft) });
  return [fill(BLOCK_WORDS.exception, { which, where })];
}

/** What comes after the breaks and is never cut away: how to ask for an exception, and the command of an escalation. */
function tail(verdict: Block, breaks: readonly Break[], total: number): string[] {
  const command = verdict.kind === 'escalate' ? verdict.escalation?.allow_command : undefined;
  // The command is given whole: a shortened one would allow something else, or nothing.
  return [...exceptionLines(verdict, breaks, total), ...(command === undefined ? [] : [BLOCK_WORDS.command, clean(command)])];
}

const leftLine = (left: number): string => (left === 1 ? BLOCK_WORDS.leftOne : fill(BLOCK_WORDS.leftMany, { count: left }));

/** The text of a redirect or an escalation, at most `maxChars` characters long. */
export function renderBlock(verdict: Block, { maxChars }: BlockTextOptions): string {
  const breaks: readonly Break[] = [verdict, ...(verdict.more_breaks ?? [])];
  const total = breaks.length + (verdict.omitted ?? 0);
  const header = (at: number): string[] => (total === 1 ? [] : [fill(BLOCK_WORDS.break, { at: at + 1, total })]);
  const before = head(verdict);
  const after = tail(verdict, breaks, total);
  const compose = (sections: readonly string[]): string =>
    [...before, ...sections, ...(total > sections.length ? [leftLine(total - sections.length)] : []), ...after].join('\n');

  const sections = breaks.map((broken, at) => {
    const { lead, facts, trail } = parts(broken);
    return [...header(at), ...lead, ...facts, ...trail].join('\n');
  });
  for (let shown = sections.length; shown > 0; shown -= 1) {
    const text = compose(sections.slice(0, shown));
    if (text.length <= maxChars) return text;
  }

  // The first break alone is too long: its facts are cut.
  const { lead, facts, trail } = parts(verdict);
  const start = [...header(0), ...lead];
  const room = maxChars - compose([[...start, ...trail].join('\n')]).length - 1;
  const fitted = cut(facts.join('\n'), Math.max(room, 0));
  const left = total > 1 ? [leftLine(total - 1)] : [];
  const body = [...before, ...start, ...(fitted === '' ? [] : [fitted]), ...trail, ...left].join('\n');
  // What follows the breaks is kept whole: the cut takes from what stands before it.
  if (after.length === 0) return cut(body, maxChars);
  const kept = after.join('\n');
  return cut(`${cut(body, maxChars - kept.length - 1)}\n${kept}`, maxChars);
}
