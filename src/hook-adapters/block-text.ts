/**
 * The one text of a block, for every agent host (D-19, D-27, D-30, D-31, D-46). Each break gives the approved way, then
 * the rule, then the facts with their sources. A text over the host's limit is cut after a whole break and says how many
 * are left. A value of a verdict is untrusted: each is kept on its line, behind words of Atlas's own, so none can pose as
 * a line of Atlas's.
 */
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

const ALREADY_WRITTEN = 'This change is already in the file. Correct it there: Atlas does not change or revert files.';
const AUTHOR = 'that names its author as `generated.by: agent:<name>`.';
/** Where drafts go, when the verdict names no path. */
const DRAFTS = 'okf/atlas/drafts/exceptions/';
/** The Rulebook's id of the rule about the protected files. An adapter reads a verdict and not the Rulebook. */
const PROTECTED_RULE = 'atlas/protected-files';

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
  if (more.length === 0) return [`Example: ${cut(first, VALUE_MAX_CHARS)}`];
  return ['Example:', ...cut([first, ...more].map((line) => `  ${line}`).join('\n'), VALUE_MAX_CHARS).split('\n')];
}

function factLine({ statement, citation }: Break['facts'][number]): string {
  const { source, url, read_at, read_at_version, verified_by } = citation;
  const from = [
    `source: ${oneLine(source)}${url === undefined || url === source ? '' : `, ${oneLine(url)}`}`,
    ...(read_at === undefined ? [] : [`read ${oneLine(read_at)}`]),
    ...(read_at_version === undefined ? [] : [`version ${oneLine(read_at_version)}`]),
    ...(verified_by === undefined ? [] : [`verified by ${oneLine(verified_by)}`]),
  ];
  return `- ${oneLine(statement)} (${from.join('; ')})`;
}

/** One break in three parts, so that a cut can fall inside the facts and leave what stands around them. */
function parts({ rule, approved_way, facts, path, key }: Break): { readonly lead: string[]; readonly facts: string[]; readonly trail: string[] } {
  const where = [...(path === undefined ? [] : [oneLine(path)]), ...(key === undefined ? [] : [path === undefined ? oneLine(key) : `(${oneLine(key)})`])];
  const verified = [
    ...(rule.verified_by === undefined ? [] : [`Verified by: ${oneLine(rule.verified_by)}.`]),
    ...(rule.status === undefined ? [] : [`Status: ${rule.status}.`]),
  ];
  return {
    lead: [
      `Approved way: ${oneLine(approved_way.text)}`,
      ...exampleLines(approved_way.example),
      `Rule: ${oneLine(rule.title)} (${oneLine(rule.id)}, ${oneLine(rule.source)})`,
      ...(where.length === 0 ? [] : [`Where: ${where.join(' ')}`]),
      'Facts:',
    ],
    facts: facts.map(factLine),
    trail: verified.length === 0 ? [] : [verified.join(' ')],
  };
}

/** What comes before the breaks. An escalation says first what to do (D-19). */
function head(verdict: Block): string[] {
  const already = verdict.already_written === true ? [ALREADY_WRITTEN] : [];
  if (verdict.kind === 'escalate') {
    const { escalation } = verdict;
    return [...already, escalation === undefined ? 'Atlas blocked this change until a person decides.' : oneLine(escalation.instruction)];
  }
  return already.length > 0 ? already : ['Atlas blocked this change.'];
}

/**
 * Whether anything in the repository can allow a break. The protected files take no exception, and only the business's
 * own repository opens a rule of a shared bundle.
 */
const takesException = ({ rule }: Break): boolean => rule.id !== PROTECTED_RULE && rule.bundle === undefined;

/** How to ask for an exception, for the first shown break that takes one. Nothing when none does. */
function exceptionLines(verdict: Block, breaks: readonly Break[], total: number): string[] {
  const at = breaks.findIndex(takesException);
  if (at === -1) return [];
  // The verdict's draft is the first break's. That of another break is not named.
  const draft = at === 0 ? verdict.draft_path : undefined;
  const which = total === 1 || (at === 0 && draft === undefined) ? '' : ` to break ${String(at + 1)}`;
  const where = draft === undefined ? `under ${DRAFTS}` : `at ${oneLine(draft)}`;
  return [`To ask for an exception${which}, write a draft ${where} ${AUTHOR}`];
}

/** What comes after the breaks and is never cut away: how to ask for an exception, and the command of an escalation. */
function tail(verdict: Block, breaks: readonly Break[], total: number): string[] {
  const command = verdict.kind === 'escalate' ? verdict.escalation?.allow_command : undefined;
  // The command is given whole: a shortened one would allow something else, or nothing.
  return [...exceptionLines(verdict, breaks, total), ...(command === undefined ? [] : ['Command that would allow it:', clean(command)])];
}

const leftLine = (left: number): string =>
  left === 1
    ? '1 more break is not shown. Run `gsd-atlas ask check` to see it.'
    : `${String(left)} more breaks are not shown. Run \`gsd-atlas ask check\` to see them.`;

/** The text of a redirect or an escalation, at most `maxChars` characters long. */
export function renderBlock(verdict: Block, { maxChars }: BlockTextOptions): string {
  const breaks: readonly Break[] = [verdict, ...(verdict.more_breaks ?? [])];
  const total = breaks.length + (verdict.omitted ?? 0);
  const header = (at: number): string[] => (total === 1 ? [] : [`Break ${String(at + 1)} of ${String(total)}:`]);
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
  return cut(compose([[...start, ...(fitted === '' ? [] : [fitted]), ...trail].join('\n')]), maxChars);
}
