/**
 * The Claude Code adapter (ADR 31 decisions 8 and 13, Proposed): a hook payload becomes a `tell` event, and the verdict
 * becomes the output Claude Code accepts. Payloads are untrusted. What the adapter cannot read or answer gives an empty
 * success, so the agent's action goes on (fail open).
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import { PROTOCOL_VERSION, eventId, verdictSchema } from '../host-client/index.ts';
import type { HostClient, ProfileStatus, TellEvent, Verdict } from '../host-client/index.ts';
import type { ClaudeHookOutput } from './claude-code-output.ts';

export const CLAUDE_CODE_SURFACE = 'claude-code';

const text = z.string().min(1);
/** Loose objects: Claude Code adds fields over time, and Atlas reads only these. */
const common = { session_id: text, cwd: text, agent_id: z.string().optional() };
const preToolUse = z.looseObject({
  ...common,
  hook_event_name: z.literal('PreToolUse'),
  tool_name: z.enum(['Write', 'Edit', 'MultiEdit']),
  tool_use_id: z.string().optional(),
  tool_input: z.looseObject({
    file_path: text,
    content: z.string().optional(),
    new_string: z.string().optional(),
    edits: z.array(z.looseObject({ new_string: z.string() })).optional(),
  }),
});

/** The text a Write, Edit or MultiEdit would put in the file. */
function proposedContent(input: z.infer<typeof preToolUse>['tool_input']): string | undefined {
  return input.content ?? input.new_string ?? input.edits?.map((edit) => edit.new_string).join('\n');
}

/** The event a hook payload stands for, or undefined when the payload cannot be read or names another tool. */
export function toTellEvent(eventName: 'PreToolUse', payload: unknown): TellEvent | undefined {
  const parsed = preToolUse.safeParse(payload);
  if (!parsed.success) return undefined;
  const input = parsed.data;
  if (!path.isAbsolute(input.cwd)) return undefined;
  const file = path.relative(input.cwd, path.resolve(input.cwd, input.tool_input.file_path));
  if (file === '') return undefined;
  const agent = input.agent_id === undefined || input.agent_id === '' ? {} : { agent_id: input.agent_id };
  const content = proposedContent(input.tool_input);
  return {
    id: eventId({
      surface: CLAUDE_CODE_SURFACE,
      sessionId: input.session_id,
      ...(input.agent_id === undefined ? {} : { agentId: input.agent_id }),
      eventName,
      ...(input.tool_use_id === undefined ? {} : { toolUseId: input.tool_use_id }),
      payloadSha256: createHash('sha256').update(JSON.stringify(payload)).digest('hex'),
    }),
    kind: 'before_action',
    action: input.tool_name === 'Write' ? 'write' : 'edit',
    paths: [file],
    ...(content === undefined ? {} : { proposed_content: content }),
    session: { surface: CLAUDE_CODE_SURFACE, session_id: input.session_id, ...agent, caller: 'agent', worktree: input.cwd },
  };
}

function profileLine({ status, advising_only }: ProfileStatus): string {
  return `Atlas: the environment profile is ${status}${advising_only ? ', so Atlas is advising only' : ''}.`;
}

/** The rule, the approved way, then the facts with their sources. */
function blockText({ kind, rule, approved_way, facts }: Exclude<Verdict, { kind: 'proceed' }>): string {
  return [
    kind === 'redirect' ? 'Atlas blocked this change.' : 'Atlas blocked this change until a person decides.',
    `Rule: ${rule.title} (${rule.id}, ${rule.source})`,
    `Approved way: ${approved_way.text}`,
    ...(approved_way.example === undefined ? [] : [`Example: ${approved_way.example}`]),
    'Facts:',
    ...facts.map((fact) => `- ${fact.statement} (source: ${fact.citation.source})`),
  ].join('\n');
}

const output = (hookSpecificOutput: ClaudeHookOutput['hookSpecificOutput']): string => JSON.stringify({ hookSpecificOutput });

/** The body for a PreToolUse verdict. It never allows: an explicit allow would bypass the user's own permission flow. */
export function toPreToolUseResponse(verdict: Verdict): string {
  if (verdict.kind !== 'proceed') {
    return output({ hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: blockText(verdict) });
  }
  const context = [verdict.profile.advising_only ? profileLine(verdict.profile) : '', verdict.context ?? ''].filter((line) => line !== '').join('\n');
  return context === '' ? '' : output({ hookEventName: 'PreToolUse', additionalContext: context });
}

interface HookReply {
  readonly status: number;
  readonly body: string;
}

export interface ClaudeCodeHookHandler {
  /** Answer one hook call. The arguments are those the hook route passes on. */
  handle(surface: string, event: string, body: string): Promise<HookReply>;
  /** Payloads that could not be read since the handler was made, for `status`. */
  diagnostics(): { readonly malformed: number };
}

/** A success with nothing to say: the agent's action goes on. */
const SILENT: HookReply = { status: 200, body: '' };

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

/** The verdict body for one event, or an empty one when the host cannot be reached or does not give a verdict. */
async function answer(client: HostClient, event: TellEvent): Promise<HookReply> {
  try {
    const envelope = await client.handle({ protocol: PROTOCOL_VERSION, kind: 'tell', args: event, worktree: event.session.worktree });
    const verdict = envelope.ok ? verdictSchema.safeParse(envelope.data) : undefined;
    return verdict?.success === true ? { status: 200, body: toPreToolUseResponse(verdict.data) } : SILENT;
  } catch {
    return SILENT;
  }
}

/** Only PreToolUse is answered over HTTP; SessionStart and PreCompact are command hooks. */
export function createClaudeCodeHookHandler(client: HostClient): ClaudeCodeHookHandler {
  let malformed = 0;
  return {
    handle: async (surface, event, body) => {
      if (surface !== CLAUDE_CODE_SURFACE || event !== 'pre-tool-use') return { status: 404, body: '' };
      const told = toTellEvent('PreToolUse', parseJson(body));
      if (told !== undefined) return answer(client, told);
      malformed += 1;
      return SILENT;
    },
    diagnostics: () => ({ malformed }),
  };
}
