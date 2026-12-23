/**
 * The short context an agent gets at session start and before compaction (GUIDE-14, PROF-05). It holds only Atlas's own
 * fields, never repository text.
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
  readonly outage?: string | undefined;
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
    ...list('Open findings', input.openFindings),
    ...list('Open checklist items', input.openChecklist),
    ...(input.outage === undefined || input.outage === '' ? [] : [input.outage]),
  ];
  return cap(lines.join('\n'));
}
