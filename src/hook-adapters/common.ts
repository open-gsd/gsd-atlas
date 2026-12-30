/**
 * What every agent host's adapter shares, so that they differ only in transport (D-33): the events that carry no file
 * change, the id and session of an event, and which lines an answer says. Each adapter reads its own payloads for the
 * rest, and wraps what is said in its host's own output.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';

import { eventId } from '../host-client/index.ts';
import type { ProfileStatus, Session, TellEvent, Verdict } from '../host-client/index.ts';
import { cut } from './block-text.ts';

export const text = z.string().min(1);
/** Of loose objects: an agent host adds fields over time, and Atlas reads only the ones named here. */
export const common = { session_id: text, cwd: text.refine((value) => path.isAbsolute(value)), agent_id: z.string().optional() };

/** A shell command. Only which call it is, and where, goes into its event. */
const shellCommand = z.looseObject({
  ...common,
  hook_event_name: z.enum(['PreToolUse', 'PostToolUse', 'PostToolUseFailure']),
  tool_name: z.literal('Bash'),
  /** Without it the events before and after a command could not be told to be of one command. */
  tool_use_id: text,
});
const stop = z.looseObject({ ...common, hook_event_name: z.literal('Stop') });
const sessionStart = z.looseObject({ ...common, hook_event_name: z.literal('SessionStart'), source: z.string().optional() });
const preCompact = z.looseObject({ ...common, hook_event_name: z.literal('PreCompact'), trigger: z.string().optional() });

/**
 * The id of an event and the session it came from. The same payload gives the same id, so a repeated call is answered
 * with the stored verdict. An event with no tool-use id is told apart by its source and a hash of the whole payload.
 */
export function identity(
  surface: string,
  eventName: string,
  input: { readonly session_id: string; readonly cwd: string; readonly agent_id?: string | undefined },
  payload: unknown,
  parts: { readonly toolUseId?: string | undefined; readonly source?: string | undefined },
): { readonly id: string; readonly session: Session } {
  const agentId = input.agent_id === '' ? undefined : input.agent_id;
  return {
    id: eventId({
      surface,
      sessionId: input.session_id,
      ...(agentId === undefined ? {} : { agentId }),
      eventName,
      ...(parts.toolUseId === undefined ? {} : { toolUseId: parts.toolUseId }),
      ...(parts.source === undefined ? {} : { source: parts.source }),
      payloadSha256: createHash('sha256').update(JSON.stringify(payload)).digest('hex'),
    }),
    session: {
      surface,
      session_id: input.session_id,
      ...(agentId === undefined ? {} : { agent_id: agentId }),
      caller: 'agent',
      worktree: input.cwd,
    },
  };
}

/**
 * The name both events of one command are told under. The diff check finds what it noted before a command by the event
 * id, so the two share one; the ledger keeps them apart by their kind.
 */
const COMMAND_EVENT = 'Bash';

/** The event before or after a shell command, or undefined when the payload is not of one. */
export function commandEvent(surface: string, eventName: string, payload: unknown): TellEvent | undefined {
  const input = shellCommand.safeParse(payload).data;
  if (input?.hook_event_name !== eventName) return undefined;
  return {
    ...identity(surface, COMMAND_EVENT, input, payload, { toolUseId: input.tool_use_id }),
    kind: eventName === 'PreToolUse' ? 'before_action' : 'after_action',
    action: 'command',
  };
}

export type SessionEventName = 'SessionStart' | 'PreCompact' | 'Stop';

/** The event of a session's start, of a compaction or of a Stop, or undefined when the payload is not of one. */
export function sessionEvent(surface: string, eventName: SessionEventName, payload: unknown): TellEvent | undefined {
  if (eventName === 'SessionStart') {
    const input = sessionStart.safeParse(payload).data;
    return input && { ...identity(surface, eventName, input, payload, { source: input.source }), kind: 'session_start' };
  }
  if (eventName === 'PreCompact') {
    const input = preCompact.safeParse(payload).data;
    return input && { ...identity(surface, eventName, input, payload, { source: input.trigger }), kind: 'before_compaction' };
  }
  const input = stop.safeParse(payload).data;
  return input && { ...identity(surface, eventName, input, payload, {}), kind: 'stop' };
}

// ---------------------------------------------------------------------------------------------
// What an answer says.

/** A text made to fit the room it is given. */
export type Render = (room: number) => string;

/** A block's text for one agent host, which limits it. */
export type BlockOf = (verdict: Exclude<Verdict, { kind: 'proceed' }>) => Render;

/** A verdict on an event, or why the host could not give one. */
export type SessionOutputInput = Verdict | { readonly unreachable: string };

export const cutTo =
  (value: string): Render =>
  (room) =>
    cut(value, room);

function profileLine({ status, advising_only }: ProfileStatus): string {
  return `Atlas: the environment profile is ${status}.${advising_only ? ' Atlas only recommends.' : ''}`;
}

/** The most files of others a message names, and the most characters of one of their paths. */
const ELSEWHERE_MAX = 10;
const PATH_MAX_CHARS = 200;
const JUDGED_LATER = 'The commit check and CI check these files.';

/** The changed files that are not this session's (D-29), on one line. Undefined: there are none. */
function elsewhereLine({ elsewhere = [] }: Verdict): string | undefined {
  if (elsewhere.length === 0) return undefined;
  // A file's name is untrusted: it is kept on the line, so that it cannot pose as a line of Atlas's.
  const named = elsewhere.slice(0, ELSEWHERE_MAX).map(({ path: file }) => cut(file.replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, ' '), PATH_MAX_CHARS));
  const left = elsewhere.length - named.length;
  return `Not from this session: ${named.join(', ')}${left > 0 ? ` and ${String(left)} more` : ''}`;
}

/** `render` with `line` after it, which the cut of a long text never takes. */
const endingWith = (render: Render, line: string | undefined): Render =>
  line === undefined ? render : (room) => `${render(room - line.length - 1)}\n${line}`;

/** What goes with an edit that is let through: where the profile stands when it matters, and what was not checked. */
export function passingContext(verdict: Extract<Verdict, { kind: 'proceed' }>): string {
  return [verdict.profile.advising_only ? profileLine(verdict.profile) : '', verdict.context ?? ''].filter((line) => line !== '').join('\n');
}

/**
 * What is said after a command: what it broke, or what is advised and which files are not its own. Nothing blocks there.
 * Undefined: there is nothing to say.
 */
export function afterCommandSaid(verdict: Verdict, blockOf: BlockOf): Render | undefined {
  const line = elsewhereLine(verdict);
  if (verdict.kind !== 'proceed') return endingWith(blockOf(verdict), line);
  const context = verdict.context ?? '';
  if (context !== '') return endingWith(cutTo(context), line);
  return line === undefined ? undefined : cutTo(line);
}

/**
 * What is said at Stop. `holds`: a redirect keeps the session going with the breaks, once. Anything else is for the
 * person and lets the session end (D-28); files of others never hold a session. Undefined: there is nothing to say.
 */
export function stopSaid(verdict: Verdict, blockOf: BlockOf): { readonly holds: boolean; readonly render: Render } | undefined {
  const line = elsewhereLine(verdict);
  if (verdict.kind === 'proceed') return line === undefined ? undefined : { holds: false, render: cutTo(`${line}\n${JUDGED_LATER}`) };
  return { holds: verdict.kind === 'redirect', render: endingWith(blockOf(verdict), line) };
}

/** The reason comes last, so that a cut never takes what the agent needs to know. */
function unreachableText(lead: string, reason: string): string {
  return `${lead}. It does not check changes, and it stops no edit. To see the cause, run \`gsd-atlas status\`. (${reason})`;
}

/** A block's text, or the verdict's context, which the Guide renders, or at least where the profile stands. */
export function sessionSaid(eventName: 'SessionStart' | 'PreCompact', input: SessionOutputInput, blockOf: BlockOf): Render {
  if ('unreachable' in input) {
    const lead = eventName === 'SessionStart' ? 'Atlas does not give an answer' : 'Atlas gave no answer before this compaction';
    return cutTo(unreachableText(lead, input.unreachable));
  }
  if (input.kind !== 'proceed') return blockOf(input);
  return cutTo(input.context ?? profileLine(input.profile));
}
