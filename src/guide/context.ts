/**
 * The short context an agent gets at session start and before compaction (GUIDE-14, PROF-05). Of the rules it holds
 * counts and Atlas's own words and names, never a rule's text or a rule file's name (T-05-78). The open findings name
 * the files the session itself wrote, cleaned.
 */
import type { ProfileStatus } from './verdict.ts';

/** The most characters of hook context Claude Code takes. */
export const CONTEXT_MAX_CHARS = 10_000;

const CUT = ' [cut]';

export interface SessionContext {
  readonly profile: ProfileStatus;
  readonly openFindings: readonly string[];
  readonly openChecklist: readonly string[];
  /** The question tools that answer. These and `notBuilt` are listed so that a host that loads tools late finds them. */
  readonly intents: readonly string[];
  /** The question tools that answer `not_built`. */
  readonly notBuilt: readonly string[];
  readonly rules?: SessionRules | undefined;
  /** Given once: the rules came into force under a profile confirmed by an earlier Atlas version (D-37). */
  readonly notice?: { readonly enforced: number } | undefined;
  readonly outage?: string | undefined;
}

/** What a session is told of the repository's rules. `status` names what is only counted here. */
export interface SessionRules {
  readonly unreadable: number;
  /** Exceptions whose recorded fact changed, and exceptions whose last day has passed. */
  readonly review: number;
  readonly ended: number;
  /** Changes and drafts that wait for a person. */
  readonly waiting: number;
  /** Atlas's own names of the sources that failed. */
  readonly failed: readonly string[];
  /** Set while the facts are not ready. */
  readonly facts?: 'building' | 'missing' | 'off' | undefined;
}

/** Atlas's own words of the session context. Each `{name}` is a place for a value. */
export const CONTEXT_WORDS = {
  title: 'Atlas session context',
  profile: 'Profile: {status}',
  advising: 'Profile: {status}. Atlas only recommends.',
  changed: 'Profile: changed. Its inputs are different. Atlas uses the confirmed profile.',
  tools: 'Atlas tools: {tools}',
  notAvailable: 'Tools not available: {tools}',
  notice: {
    one: 'With this Atlas version, {count} rule stops edits in this repository.',
    many: 'With this Atlas version, {count} rules stop edits in this repository.',
  },
  lower: '`gsd-atlas rules lower <rule>` makes a rule only recommend.',
  rules: 'Rules: {parts}. `gsd-atlas status` shows them.',
  unreadable: { one: '{count} rule file cannot be read', many: '{count} rule files cannot be read' },
  review: { one: '{count} exception to examine', many: '{count} exceptions to examine' },
  ended: { one: '{count} exception after its last day', many: '{count} exceptions after their last day' },
  waiting: { one: '{count} item that waits for approval', many: '{count} items that wait for approval' },
  failed: 'Rule sources that Atlas cannot read: {sources}',
  nodeFacts: 'Node facts: {state}',
  factStates: {
    building: 'download in progress. Until Atlas has them, it does not check the rules that use them.',
    missing: 'missing. Atlas does not check the rules that use them.',
    off: 'the download is off.',
  },
  breaks: 'Breaks to correct',
  checklist: 'Checklist items to complete',
  none: '{title}: none',
  noneRecorded: '{title}: none recorded',
  listHead: '{title}:',
} as const;

/** `template` with each `{name}` it holds replaced once. A value is never read for slots of its own. */
export const fill = (template: string, slots: Readonly<Record<string, string | number>>): string =>
  template.replace(/\{(\w+)\}/g, (slot, name: string) => String(slots[name] ?? slot));

const counted = (count: number, words: { readonly one: string; readonly many: string }): string[] =>
  count === 0 ? [] : [fill(count === 1 ? words.one : words.many, { count })];

function noticeLines({ notice }: SessionContext): string[] {
  if (notice === undefined) return [];
  const words = notice.enforced === 1 ? CONTEXT_WORDS.notice.one : CONTEXT_WORDS.notice.many;
  return [`${fill(words, { count: notice.enforced })} ${CONTEXT_WORDS.lower}`];
}

function ruleLines({ rules }: SessionContext): string[] {
  if (rules === undefined) return [];
  const { unreadable, review, ended, waiting, failed, facts } = rules;
  const parts = [
    ...counted(unreadable, CONTEXT_WORDS.unreadable),
    ...counted(review, CONTEXT_WORDS.review),
    ...counted(ended, CONTEXT_WORDS.ended),
    ...counted(waiting, CONTEXT_WORDS.waiting),
    ...(failed.length === 0 ? [] : [fill(CONTEXT_WORDS.failed, { sources: failed.join(', ') })]),
  ];
  return [
    ...(parts.length === 0 ? [] : [fill(CONTEXT_WORDS.rules, { parts: parts.join('. ') })]),
    ...(facts === undefined ? [] : [fill(CONTEXT_WORDS.nodeFacts, { state: CONTEXT_WORDS.factStates[facts] })]),
  ];
}

function profileLine({ status, advising_only }: ProfileStatus): string {
  if (advising_only) return fill(CONTEXT_WORDS.advising, { status });
  return status === 'changed' ? CONTEXT_WORDS.changed : fill(CONTEXT_WORDS.profile, { status });
}

/** `empty` says what an empty list means: that there is none, or only that none was recorded. */
function list(title: string, items: readonly string[], empty: string): string[] {
  return items.length === 0 ? [fill(empty, { title })] : [fill(CONTEXT_WORDS.listHead, { title }), ...items.map((item) => `- ${item}`)];
}

/** At most `CONTEXT_MAX_CHARS`, ending with the marker when cut, and never between the halves of a surrogate pair. */
function cap(text: string): string {
  if (text.length <= CONTEXT_MAX_CHARS) return text;
  let end = CONTEXT_MAX_CHARS - CUT.length;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return text.slice(0, end) + CUT;
}

/** The fixed-size lines come first and the outage note last, so a cut takes from the end. */
export function renderSessionContext(input: SessionContext): string {
  const lines = [
    CONTEXT_WORDS.title,
    profileLine(input.profile),
    fill(CONTEXT_WORDS.tools, { tools: input.intents.join(', ') }),
    ...(input.notBuilt.length === 0 ? [] : [fill(CONTEXT_WORDS.notAvailable, { tools: input.notBuilt.join(', ') })]),
    ...noticeLines(input),
    ...ruleLines(input),
    // A look that did not finish leaves files unchecked, so an empty list says only that none was recorded.
    ...list(CONTEXT_WORDS.breaks, input.openFindings, CONTEXT_WORDS.noneRecorded),
    ...list(CONTEXT_WORDS.checklist, input.openChecklist, CONTEXT_WORDS.none),
    ...(input.outage === undefined || input.outage === '' ? [] : [input.outage]),
  ];
  return cap(lines.join('\n'));
}
