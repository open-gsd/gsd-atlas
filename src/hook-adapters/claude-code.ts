/**
 * The Claude Code adapter (ADR 31 decisions 8 and 13, Proposed): a hook payload becomes a `tell` event, and the verdict
 * becomes the output Claude Code accepts. Payloads are untrusted. What the adapter cannot read or answer gives an empty
 * success, so the agent's action goes on (fail open).
 *
 * PreToolUse is an HTTP hook. SessionStart takes no HTTP hook and PreCompact's plain output becomes instructions for
 * the compaction summary, so both are command hooks, which print what is built here.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import { PROTOCOL_VERSION, eventId, verdictSchema } from '../host-client/index.ts';
import type { FileChangeInput, HostClient, ProfileStatus, Session, TellEvent, Verdict } from '../host-client/index.ts';
import type { ClaudeHookOutput } from './claude-code-output.ts';

export const CLAUDE_CODE_SURFACE = 'claude-code';

export type ClaudeCodeEventName = 'PreToolUse' | 'SessionStart' | 'PreCompact';

const text = z.string().min(1);
/** Loose objects: Claude Code adds fields over time, and Atlas reads only these. */
const common = { session_id: text, cwd: text.refine((value) => path.isAbsolute(value)), agent_id: z.string().optional() };
/**
 * The write tools of Xcode's MCP server, under whatever name it was added. Their field names are not confirmed: they are
 * tried on a Mac in Phase 9, and a payload that names them another way goes unjudged.
 */
const XCODE_WRITE_TOOL = /^mcp__.+__Xcode(Write|Update|MV|RM)$/;
const preToolUse = z.looseObject({
  ...common,
  hook_event_name: z.literal('PreToolUse'),
  tool_name: z.union([z.enum(['Write', 'Edit', 'MultiEdit']), z.string().regex(XCODE_WRITE_TOOL)]),
  tool_use_id: z.string().optional(),
  /** Loose: each tool has its own fields, and only the ones named below are read. */
  tool_input: z.looseObject({}),
});
const sessionStart = z.looseObject({ ...common, hook_event_name: z.literal('SessionStart'), source: z.string().optional() });
const preCompact = z.looseObject({ ...common, hook_event_name: z.literal('PreCompact'), trigger: z.string().optional() });

type ToolInput = Readonly<Record<string, unknown>>;
type TextEdit = NonNullable<FileChangeInput['edits']>[number];
/** What a tool call does to files, as its event says it. */
type Described = Pick<TellEvent, 'paths' | 'proposed_content' | 'changes'> & { readonly action: 'write' | 'edit' };

const PATH_FIELDS = ['file_path', 'filePath', 'path'] as const;

/** The first of `names` that holds a text. */
function textOf(input: ToolInput, ...names: readonly string[]): string | undefined {
  for (const name of names) {
    const value = input[name];
    if (typeof value === 'string') return value;
  }
  return undefined;
}

/** A path the tool names, from the session's directory. Undefined: it names none, or the directory itself. */
function fileOf(cwd: string, input: ToolInput, ...names: readonly string[]): string | undefined {
  const named = textOf(input, ...names);
  if (named === undefined || named === '') return undefined;
  const file = path.relative(cwd, path.resolve(cwd, named));
  return file === '' ? undefined : file;
}

/** One replacement, or undefined without both its texts. An empty old text is how a tool creates a file. */
function replacementOf(input: unknown): TextEdit | undefined {
  if (typeof input !== 'object' || input === null) return undefined;
  const fields = input as ToolInput;
  const old_text = textOf(fields, 'old_string', 'oldString', 'old_text', 'oldText');
  const new_text = textOf(fields, 'new_string', 'newString', 'new_text', 'newText');
  if (old_text === undefined || new_text === undefined) return undefined;
  const all = fields['replace_all'] ?? fields['replaceAll'];
  return { old_text, new_text, ...(typeof all === 'boolean' ? { replace_all: all } : {}) };
}

function writing(file: string, content: string | undefined): Described {
  return { action: 'write', paths: [file], ...(content === undefined ? {} : { proposed_content: content }) };
}

/**
 * The replacements a call makes in one file. A change can not carry an empty old text, so a first replacement that
 * creates the file becomes a write. One that can not be read leaves the event without changes, which is not judged.
 */
function editing(file: string, replacements: readonly (TextEdit | undefined)[]): Described {
  const unread: Described = { action: 'edit', paths: [file] };
  const edits = replacements.filter((each) => each !== undefined);
  const [first, ...rest] = edits;
  if (first === undefined || edits.length !== replacements.length) return unread;
  const created = first.old_text === '' ? first.new_text : undefined;
  const after = created === undefined ? edits : rest;
  if (after.some((each) => each.old_text === '')) return unread;
  if (created === undefined) return { ...unread, changes: [{ path: file, operation: 'edit', edits: after }] };
  if (after.length === 0) return writing(file, created);
  return {
    action: 'write',
    paths: [file],
    changes: [
      { path: file, operation: 'write', content: created },
      { path: file, operation: 'edit', edits: after },
    ],
  };
}

/** What a call of `tool` does, or undefined when it names no file. */
function describedBy(tool: string, cwd: string, input: ToolInput): Described | undefined {
  const xcode = XCODE_WRITE_TOOL.exec(tool)?.[1];
  if (xcode === 'MV') {
    const from = fileOf(cwd, input, 'sourcePath', 'source_path', ...PATH_FIELDS);
    const to = fileOf(cwd, input, 'destinationPath', 'destination_path', 'destination', 'to');
    if (from === undefined || to === undefined) return undefined;
    return { action: 'edit', paths: [from, to], changes: [{ path: from, operation: 'move', to }] };
  }
  const file = fileOf(cwd, input, ...(xcode === undefined ? (['file_path'] as const) : PATH_FIELDS));
  if (file === undefined) return undefined;
  if (xcode === 'RM') return { action: 'edit', paths: [file], changes: [{ path: file, operation: 'delete' }] };
  if (tool === 'Write') return writing(file, textOf(input, 'content'));
  if (tool === 'Edit') return editing(file, [replacementOf(input)]);
  if (tool === 'MultiEdit') return editing(file, Array.isArray(input['edits']) ? input['edits'].map(replacementOf) : []);
  // An Xcode write or update, told apart by the texts it carries and not by its name.
  const replacement = replacementOf(input);
  if (replacement !== undefined) return editing(file, [replacement]);
  const content = textOf(input, 'content');
  return content === undefined && xcode === 'Update' ? editing(file, []) : writing(file, content);
}

/**
 * The id of an event and the session it came from. The same payload gives the same id, so a repeated call is answered
 * with the stored verdict. An event with no tool-use id is told apart by its source and a hash of the whole payload.
 */
function identity(
  eventName: ClaudeCodeEventName,
  input: { readonly session_id: string; readonly cwd: string; readonly agent_id?: string | undefined },
  payload: unknown,
  parts: { readonly toolUseId?: string | undefined; readonly source?: string | undefined },
): { readonly id: string; readonly session: Session } {
  const agentId = input.agent_id === '' ? undefined : input.agent_id;
  return {
    id: eventId({
      surface: CLAUDE_CODE_SURFACE,
      sessionId: input.session_id,
      ...(agentId === undefined ? {} : { agentId }),
      eventName,
      ...(parts.toolUseId === undefined ? {} : { toolUseId: parts.toolUseId }),
      ...(parts.source === undefined ? {} : { source: parts.source }),
      payloadSha256: createHash('sha256').update(JSON.stringify(payload)).digest('hex'),
    }),
    session: {
      surface: CLAUDE_CODE_SURFACE,
      session_id: input.session_id,
      ...(agentId === undefined ? {} : { agent_id: agentId }),
      caller: 'agent',
      worktree: input.cwd,
    },
  };
}

/** The event a hook payload stands for, or undefined when the payload cannot be read or names another tool. */
export function toTellEvent(eventName: ClaudeCodeEventName, payload: unknown): TellEvent | undefined {
  if (eventName === 'SessionStart') {
    const input = sessionStart.safeParse(payload).data;
    return input && { ...identity(eventName, input, payload, { source: input.source }), kind: 'session_start' };
  }
  if (eventName === 'PreCompact') {
    const input = preCompact.safeParse(payload).data;
    return input && { ...identity(eventName, input, payload, { source: input.trigger }), kind: 'before_compaction' };
  }
  const input = preToolUse.safeParse(payload).data;
  if (input === undefined) return undefined;
  const described = describedBy(input.tool_name, input.cwd, input.tool_input);
  return described && { ...identity(eventName, input, payload, { toolUseId: input.tool_use_id }), kind: 'before_action', ...described };
}

/** Claude Code takes at most 10,000 characters of hook output as context, so every output stays under that. */
const OUTPUT_LIMIT = 10_000;
const CUT = ' [cut]';

/** At most `max` characters, ending with the marker when cut, and never between the halves of a surrogate pair. */
function cut(value: string, max: number): string {
  if (value.length <= max) return value;
  let end = max - CUT.length;
  const last = value.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return value.slice(0, end) + CUT;
}

/** The JSON output around `value`, with `value` cut until the whole is under the limit: escaping lengthens it. */
function output(value: string, around: (value: string) => ClaudeHookOutput['hookSpecificOutput']): string {
  let room = OUTPUT_LIMIT - 1;
  let body = JSON.stringify({ hookSpecificOutput: around(cut(value, room)) });
  while (body.length >= OUTPUT_LIMIT) {
    // One character is at most six once escaped, so this never cuts more than it has to.
    room -= Math.ceil((body.length - OUTPUT_LIMIT + 1) / 6);
    body = JSON.stringify({ hookSpecificOutput: around(cut(value, room)) });
  }
  return body;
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

/** The body for a PreToolUse verdict. It never allows: an explicit allow would bypass the user's own permission flow. */
export function toPreToolUseResponse(verdict: Verdict): string {
  if (verdict.kind !== 'proceed') {
    return output(blockText(verdict), (reason) => ({ hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason }));
  }
  const context = [verdict.profile.advising_only ? profileLine(verdict.profile) : '', verdict.context ?? ''].filter((line) => line !== '').join('\n');
  return context === '' ? '' : output(context, (additionalContext) => ({ hookEventName: 'PreToolUse', additionalContext }));
}

/** A verdict on a session event, or why the host could not give one. */
export type SessionOutputInput = Verdict | { readonly unreachable: string };

/** The verdict's context, which the Guide renders, or at least where the profile stands. */
function sessionText(verdict: Verdict): string {
  if (verdict.kind !== 'proceed') return blockText(verdict);
  return verdict.context ?? profileLine(verdict.profile);
}

/** The reason comes last, so that a cut never takes what the agent needs to know. */
function unreachableText(lead: string, reason: string): string {
  return `${lead}: nothing is checked, and edits are not blocked. Run \`gsd-atlas status\` to see why. (${reason})`;
}

/** What the SessionStart command hook prints. */
export function sessionStartOutput(input: SessionOutputInput): string {
  const value = 'unreachable' in input ? unreachableText('Atlas is unreachable', input.unreachable) : sessionText(input);
  return output(value, (additionalContext) => ({ hookEventName: 'SessionStart', additionalContext }));
}

/** What the PreCompact command hook prints: plain text, which Claude Code adds to the compaction instructions. */
export function preCompactOutput(input: SessionOutputInput): string {
  const value = 'unreachable' in input ? unreachableText('Atlas was unreachable before this compaction', input.unreachable) : sessionText(input);
  return cut(value, OUTPUT_LIMIT - 1);
}

interface HookReply {
  readonly status: number;
  readonly body: string;
}

export interface ClaudeCodeHookHandler {
  /** Answer one hook call. The arguments are those the hook route passes on. */
  handle(surface: string, event: string, body: string): Promise<HookReply>;
}

export interface ClaudeCodeHookOptions {
  /** Called for each payload that is not an edit this adapter can read. The agent goes on unchecked, so `status` says it. */
  readonly onMalformed?: () => void;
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

/** Only PreToolUse is answered over HTTP. */
export function createClaudeCodeHookHandler(client: HostClient, options: ClaudeCodeHookOptions = {}): ClaudeCodeHookHandler {
  return {
    handle: async (surface, event, body) => {
      if (surface !== CLAUDE_CODE_SURFACE || event !== 'pre-tool-use') return { status: 404, body: '' };
      const told = toTellEvent('PreToolUse', parseJson(body));
      if (told !== undefined) return answer(client, told);
      options.onMalformed?.();
      return SILENT;
    },
  };
}
