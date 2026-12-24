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
import path from 'node:path';
import { z } from 'zod';
import { PROTOCOL_VERSION, verdictSchema } from '../host-client/index.ts';
import type { FileChangeInput, HostClient, TellEvent, Verdict } from '../host-client/index.ts';
import { renderBlock } from './block-text.ts';
import type { ClaudeHookOutput, ClaudeStopOutput } from './claude-code-output.ts';
import { afterCommandSaid, commandEvent, common, cutTo, identity, passingContext, sessionEvent, sessionSaid, stopSaid, text } from './common.ts';
import type { BlockOf, Render, SessionOutputInput } from './common.ts';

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

/** The event a hook payload stands for, or undefined when the payload cannot be read or names another tool. */
export function toTellEvent(eventName: ClaudeCodeEventName, payload: unknown): TellEvent | undefined {
  if (eventName === 'SessionStart' || eventName === 'PreCompact' || eventName === 'Stop') {
    return sessionEvent(CLAUDE_CODE_SURFACE, eventName, payload);
  }
  // A command's text is not read: only which call it is, and where, goes on.
  const command = commandEvent(CLAUDE_CODE_SURFACE, eventName, payload);
  if (command !== undefined || eventName !== 'PreToolUse') return command;
  const input = preToolUse.safeParse(payload).data;
  if (input === undefined) return undefined;
  const described = describedBy(input.tool_name, input.cwd, input.tool_input);
  return described && { ...identity(CLAUDE_CODE_SURFACE, eventName, input, payload, { toolUseId: input.tool_use_id }), kind: 'before_action', ...described };
}

/** Claude Code takes at most 10,000 characters of hook output as context, so every output stays under that. */
const OUTPUT_LIMIT = 10_000;
/** The most characters of a block's text, which leaves room for what escaping adds. */
const CLAUDE_BLOCK_MAX_CHARS = 9000;

const blockOf: BlockOf = (verdict) => (room) => renderBlock(verdict, { maxChars: Math.min(room, CLAUDE_BLOCK_MAX_CHARS) });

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

/** The body after a command. Nothing blocks there. */
function afterCommandResponse(hookEventName: AfterCommandName, verdict: Verdict): string {
  const said = afterCommandSaid(verdict, blockOf);
  return said === undefined ? '' : output(said, (additionalContext) => ({ hookSpecificOutput: { hookEventName, additionalContext } }));
}

/** The body at Stop: it keeps the session going with the breaks, or shows the person a message. */
function stopResponse(verdict: Verdict): string {
  const said = stopSaid(verdict, blockOf);
  if (said === undefined) return '';
  return said.holds
    ? output(said.render, (reason) => ({ decision: 'block', reason }))
    : output(said.render, (systemMessage) => ({ systemMessage }));
}

/** The body for a PreToolUse verdict. It never allows: an explicit allow would bypass the user's own permission flow. */
export function toPreToolUseResponse(verdict: Verdict): string {
  if (verdict.kind !== 'proceed') {
    return output(blockOf(verdict), (reason) => ({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
    }));
  }
  const context = passingContext(verdict);
  return context === '' ? '' : output(cutTo(context), (additionalContext) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext } }));
}

/** What the SessionStart command hook prints. */
export function sessionStartOutput(input: SessionOutputInput): string {
  const render = sessionSaid('SessionStart', input, blockOf);
  return output(render, (additionalContext) => ({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } }));
}

/** What the PreCompact command hook prints: plain text, which Claude Code adds to the compaction instructions. */
export function preCompactOutput(input: SessionOutputInput): string {
  return sessionSaid('PreCompact', input, blockOf)(OUTPUT_LIMIT - 1);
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
