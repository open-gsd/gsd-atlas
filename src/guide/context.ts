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

const NOT_READY = {
  building: 'being downloaded. Rules that need them are not checked until they are here.',
  missing: 'missing. Rules that need them are not checked.',
  off: 'download turned off.',
} as const;

const counted = (count: number, one: string, many: string): string[] => (count === 0 ? [] : [`${String(count)} ${count === 1 ? one : many}`]);

function noticeLines({ notice }: SessionContext): string[] {
  if (notice === undefined) return [];
  const rules = `${String(notice.enforced)} ${notice.enforced === 1 ? 'is' : 'are'} enforced`;
  return [`Rules now block edits in this repository: ${rules}. \`gsd-atlas rules lower <rule>\` turns one into advice.`];
}

function ruleLines({ rules }: SessionContext): string[] {
  if (rules === undefined) return [];
  const { unreadable, review, ended, waiting, failed, facts } = rules;
  const parts = [
    ...counted(unreadable, 'rule file cannot be read', 'rule files cannot be read'),
    ...counted(review, 'exception to review', 'exceptions to review'),
    ...counted(ended, 'exception that ended', 'exceptions that ended'),
    ...counted(waiting, 'that waits for approval', 'that wait for approval'),
    ...(failed.length === 0 ? [] : [`source failed: ${failed.join(', ')}`]),
  ];
  return [
    ...(parts.length === 0 ? [] : [`Rules: ${parts.join('; ')}. \`gsd-atlas status\` names them.`]),
    ...(facts === undefined ? [] : [`Node facts: ${NOT_READY[facts]}`]),
  ];
}

function profileLine({ status, advising_only }: ProfileStatus): string {
  if (advising_only) return `Profile: ${status} - Atlas is advising only`;
  return status === 'changed' ? 'Profile: changed - its inputs differ, and the confirmed profile still applies' : `Profile: ${status}`;
}

function list(title: string, items: readonly string[]): string[] {
  return items.length === 0 ? [`${title}: none`] : [`${title}:`, ...items.map((item) => `- ${item}`)];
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
    'Atlas session context',
    profileLine(input.profile),
    `Atlas tools: ${input.intents.join(', ')}`,
    ...(input.notBuilt.length === 0 ? [] : [`Not built yet: ${input.notBuilt.join(', ')}`]),
    ...noticeLines(input),
    ...ruleLines(input),
    ...list('Open findings', input.openFindings),
    ...list('Open checklist items', input.openChecklist),
    ...(input.outage === undefined || input.outage === '' ? [] : [input.outage]),
  ];
  return cap(lines.join('\n'));
}
