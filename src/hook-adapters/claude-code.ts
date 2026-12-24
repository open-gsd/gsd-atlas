/**
 * The Claude Code adapter (ADR 31 decisions 8 and 13, Proposed): a hook payload becomes a `tell` event, and the verdict
 * becomes the output Claude Code accepts. Payloads are untrusted. What the adapter cannot read or answer gives an empty
 * success, so the agent's action goes on (fail open).
 *
 * PreToolUse, PostToolUse, PostToolUseFailure and Stop are HTTP hooks. SessionStart takes no HTTP hook and PreCompact's
 * plain output becomes instructions for the compaction summary, so both are command hooks, which print what is built
 * here.
 *
 * Before a shell command nothing is refused: the host only notes what the files look like, and what the command added is
 * said after it and at Stop (D-27 to D-29).
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import { PROTOCOL_VERSION, eventId, verdictSchema } from '../host-client/index.ts';
import type { FileChangeInput, HostClient, ProfileStatus, Session, TellEvent, Verdict } from '../host-client/index.ts';
import { cut, renderBlock } from './block-text.ts';
import type { ClaudeHookOutput, ClaudeStopOutput } from './claude-code-output.ts';

export const CLAUDE_CODE_SURFACE = 'claude-code';

/** The events answered over HTTP. */
type HttpEventName = 'PreToolUse' | 'PostToolUse' | 'PostToolUseFailure' | 'Stop';
type AfterCommandName = 'PostToolUse' | 'PostToolUseFailure';

export type ClaudeCodeEventName = HttpEventName | 'SessionStart' | 'PreCompact';

/** A route's last segment to the event it carries. A Map, so that no other word is a route. */
const HTTP_ROUTES: ReadonlyMap<string, HttpEventName> = new Map([
  ['pre-tool-use', 'PreToolUse'],
  ['post-tool-use', 'PostToolUse'],
  ['post-tool-use-failure', 'PostToolUseFailure'],
  ['stop', 'Stop'],
] as const);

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
/** A shell command. Its text is not read: only which call it is, and where, goes on. */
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
  eventName: string,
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

/**
 * The name both events of one command are told under. The diff check finds what it noted before a command by the event
 * id, so the two share one; the ledger keeps them apart by their kind.
 */
const COMMAND_EVENT = 'Bash';

/** The event before or after a shell command, or undefined when the payload is not of one. */
function commandEvent(eventName: 'PreToolUse' | AfterCommandName, payload: unknown): TellEvent | undefined {
  const input = shellCommand.safeParse(payload).data;
  if (input?.hook_event_name !== eventName) return undefined;
  return {
    ...identity(COMMAND_EVENT, input, payload, { toolUseId: input.tool_use_id }),
    kind: eventName === 'PreToolUse' ? 'before_action' : 'after_action',
    action: 'command',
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
  if (eventName === 'Stop') {
    const input = stop.safeParse(payload).data;
    return input && { ...identity(eventName, input, payload, {}), kind: 'stop' };
  }
  const command = commandEvent(eventName, payload);
  if (command !== undefined || eventName !== 'PreToolUse') return command;
  const input = preToolUse.safeParse(payload).data;
  if (input === undefined) return undefined;
  const described = describedBy(input.tool_name, input.cwd, input.tool_input);
  return described && { ...identity(eventName, input, payload, { toolUseId: input.tool_use_id }), kind: 'before_action', ...described };
}

/** Claude Code takes at most 10,000 characters of hook output as context, so every output stays under that. */
const OUTPUT_LIMIT = 10_000;
/** The most characters of a block's text, which leaves room for what escaping adds. */
const CLAUDE_BLOCK_MAX_CHARS = 9000;

/** A text made to fit the room it is given. */
type Render = (room: number) => string;

const cutTo =
  (value: string): Render =>
  (room) =>
    cut(value, room);

const blockOf =
  (verdict: Exclude<Verdict, { kind: 'proceed' }>): Render =>
  (room) =>
    renderBlock(verdict, { maxChars: Math.min(room, CLAUDE_BLOCK_MAX_CHARS) });

/** The JSON output around a text, which is given less room until the whole is under the limit: escaping lengthens it. */
function output(render: Render, around: (value: string) => ClaudeHookOutput | ClaudeStopOutput): string {
  let room = OUTPUT_LIMIT - 1;
  let value = render(room);
  let body = JSON.stringify(around(value));
  while (body.length >= OUTPUT_LIMIT) {
    // One character is at most six once escaped, so this never takes more than it has to.
    room = Math.min(room, value.length) - Math.ceil((body.length - OUTPUT_LIMIT + 1) / 6);
    value = render(room);
    body = JSON.stringify(around(value));
  }
  return body;
}

function profileLine({ status, advising_only }: ProfileStatus): string {
  return `Atlas: the environment profile is ${status}${advising_only ? ', so Atlas is advising only' : ''}.`;
}

/** The most files of others a message names, and the most characters of one of their paths. */
const ELSEWHERE_MAX = 10;
const PATH_MAX_CHARS = 200;
const JUDGED_LATER = 'Commit and CI judge these files.';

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

/** The body after a command: what it broke, or what is advised and which files are not its own. Nothing blocks here. */
function afterCommandResponse(hookEventName: AfterCommandName, verdict: Verdict): string {
  const line = elsewhereLine(verdict);
  const around = (additionalContext: string): ClaudeHookOutput => ({ hookSpecificOutput: { hookEventName, additionalContext } });
  if (verdict.kind !== 'proceed') return output(endingWith(blockOf(verdict), line), around);
  const context = verdict.context ?? '';
  if (context !== '') return output(endingWith(cutTo(context), line), around);
  return line === undefined ? '' : output(cutTo(line), around);
}

/**
 * The body at Stop: a redirect keeps the session going with the breaks, once; an escalation is shown to the person and
 * lets the session end (D-28). Files of others never hold a session.
 */
function stopResponse(verdict: Verdict): string {
  const line = elsewhereLine(verdict);
  const toPerson = (systemMessage: string): ClaudeStopOutput => ({ systemMessage });
  if (verdict.kind === 'proceed') return line === undefined ? '' : output(cutTo(`${line}\n${JUDGED_LATER}`), toPerson);
  const render = endingWith(blockOf(verdict), line);
  return verdict.kind === 'escalate' ? output(render, toPerson) : output(render, (reason) => ({ decision: 'block', reason }));
}

/** The body for a PreToolUse verdict. It never allows: an explicit allow would bypass the user's own permission flow. */
export function toPreToolUseResponse(verdict: Verdict): string {
  if (verdict.kind !== 'proceed') {
    return output(blockOf(verdict), (reason) => ({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
    }));
  }
  const context = [verdict.profile.advising_only ? profileLine(verdict.profile) : '', verdict.context ?? ''].filter((line) => line !== '').join('\n');
  return context === '' ? '' : output(cutTo(context), (additionalContext) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext } }));
}

/** A verdict on a session event, or why the host could not give one. */
export type SessionOutputInput = Verdict | { readonly unreachable: string };

/** A block's text, or the verdict's context, which the Guide renders, or at least where the profile stands. */
function sessionText(verdict: Verdict): Render {
  if (verdict.kind !== 'proceed') return blockOf(verdict);
  return cutTo(verdict.context ?? profileLine(verdict.profile));
}

/** The reason comes last, so that a cut never takes what the agent needs to know. */
function unreachableText(lead: string, reason: string): string {
  return `${lead}: nothing is checked, and edits are not blocked. Run \`gsd-atlas status\` to see why. (${reason})`;
}

/** What the SessionStart command hook prints. */
export function sessionStartOutput(input: SessionOutputInput): string {
  const render = 'unreachable' in input ? cutTo(unreachableText('Atlas is unreachable', input.unreachable)) : sessionText(input);
  return output(render, (additionalContext) => ({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } }));
}

/** What the PreCompact command hook prints: plain text, which Claude Code adds to the compaction instructions. */
export function preCompactOutput(input: SessionOutputInput): string {
  const render = 'unreachable' in input ? cutTo(unreachableText('Atlas was unreachable before this compaction', input.unreachable)) : sessionText(input);
  return render(OUTPUT_LIMIT - 1);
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
  /** Called for each payload this adapter cannot read. The agent goes on unchecked, so `status` says it. */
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

/** What the event `name` can carry of a verdict. A command is never refused before it runs (GUIDE-06). */
function responseTo(name: HttpEventName, event: TellEvent, verdict: Verdict): string {
  if (name === 'Stop') return stopResponse(verdict);
  if (name !== 'PreToolUse') return afterCommandResponse(name, verdict);
  return event.action === 'command' ? '' : toPreToolUseResponse(verdict);
}

/**
 * The verdict body for one event, or an empty one when the host cannot be reached or does not give a verdict. The reply
 * waits for the host, so that before a command it has noted the files by the time the command runs.
 */
async function answer(client: HostClient, name: HttpEventName, event: TellEvent): Promise<HookReply> {
  try {
    const envelope = await client.handle({ protocol: PROTOCOL_VERSION, kind: 'tell', args: event, worktree: event.session.worktree });
    const verdict = envelope.ok ? verdictSchema.safeParse(envelope.data) : undefined;
    return verdict?.success === true ? { status: 200, body: responseTo(name, event, verdict.data) } : SILENT;
  } catch {
    return SILENT;
  }
}

/** Answers the HTTP hooks. An event it does not know, one of a later version of `init` included, gets an empty success. */
export function createClaudeCodeHookHandler(client: HostClient, options: ClaudeCodeHookOptions = {}): ClaudeCodeHookHandler {
  return {
    handle: async (surface, event, body) => {
      if (surface !== CLAUDE_CODE_SURFACE) return { status: 404, body: '' };
      const name = HTTP_ROUTES.get(event);
      if (name === undefined) return SILENT;
      const told = toTellEvent(name, parseJson(body));
      if (told !== undefined) return answer(client, name, told);
      options.onMalformed?.();
      return SILENT;
    },
  };
}
