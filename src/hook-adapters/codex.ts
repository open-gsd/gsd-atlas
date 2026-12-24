/**
 * The Codex adapter (ADR 31 decisions 8 and 13, Proposed; INTG-01, D-33): a hook payload becomes a `tell` event, and the
 * verdict becomes the output Codex accepts. Codex runs command hooks only, so each call is one `gsd-atlas hook codex`
 * process. Payloads are untrusted. What the adapter cannot read or answer gives no event or no output, so the agent's
 * action goes on (fail open).
 *
 * An edit is a patch, which the call carries in `tool_input.command`, as a shell call carries its command line there. A
 * patch over several files is one event. A shell call that only applies a patch is read as that patch; any other shell
 * call is noted before it runs, and what it added is said after it and at Stop (D-27 to D-29). Codex takes no context
 * before a compaction, so what would be said there is shown to the person.
 */
import path from 'node:path';
import { z } from 'zod';

import type { FileChangeInput, TellEvent, Verdict } from '../host-client/index.ts';
import { renderBlock } from './block-text.ts';
import type { CodexHookOutput } from './codex-output.ts';
import { afterCommandSaid, commandEvent, common, identity, passingContext, sessionEvent, sessionSaid, stopSaid, cutTo, text } from './common.ts';
import type { BlockOf, Render, SessionOutputInput } from './common.ts';
import { PATCH_MAX_BYTES, parsePatch, patchPaths } from './patch.ts';

export const CODEX_SURFACE = 'codex';

/** Codex keeps about 2,500 tokens of a hook's message and moves the rest to a file, so a message stays under that. */
export const CODEX_BLOCK_MAX_CHARS = 7000;

export type CodexEventName = 'PreToolUse' | 'PostToolUse' | 'Stop' | 'SessionStart' | 'PreCompact';

/** A patch. `Edit` and `Write` are the names a matcher may use for the same tool. */
const patchCall = z.looseObject({
  ...common,
  hook_event_name: z.literal('PreToolUse'),
  tool_name: z.enum(['apply_patch', 'Edit', 'Write']),
  tool_use_id: z.string().optional(),
  tool_input: z.looseObject({ command: z.string() }),
});
/** A shell call whose command line can be read, to tell a patch in it from any other command. */
const shellLine = z.looseObject({
  ...common,
  hook_event_name: z.literal('PreToolUse'),
  tool_name: z.literal('Bash'),
  tool_use_id: text,
  tool_input: z.looseObject({ command: z.string() }),
});

/** The longest first line of a shell call that is looked at for a patch. */
const HEADER_MAX = 4096;
/**
 * The first line of a call that applies a patch from a heredoc, after at most one `cd` to a folder that is named as it
 * stands: a variable, a `~` or a second argument is not one.
 */
const HEADER =
  /^(?:cd[ \t]+(?:'([^']*)'|"([^"$`\\]*)"|([A-Za-z0-9_./@+,=:][A-Za-z0-9_./@+,=:-]*))[ \t]*&&[ \t]*)?(?:apply_patch|applypatch)[ \t]*<<[ \t]*(['"]?)([A-Za-z_]\w*)\4$/;

/**
 * The patch of a shell call that does nothing but apply one, and the folder it changes to first. Undefined: the call does
 * something else, or something more, so it is a command.
 */
function patchOfCommand(command: string): { readonly patch: string; readonly folder: string } | undefined {
  if (command.length > PATCH_MAX_BYTES + HEADER_MAX) return undefined;
  const lines = command.trim().split('\n');
  const [first = ''] = lines;
  const header = first.length > HEADER_MAX ? null : HEADER.exec(first.trimEnd());
  if (header === null) return undefined;
  const [, single, double, bare, quote, delimiter = ''] = header;
  // The shell ends the heredoc at the first such line, and runs what follows it.
  if (lines.indexOf(delimiter, 1) !== lines.length - 1) return undefined;
  const patch = lines.slice(1, -1).join('\n');
  // Under an unquoted delimiter the shell expands the body first, and runs what it substitutes.
  if (quote === '' && /[$`\\]/.test(patch)) return undefined;
  return { patch, folder: single ?? double ?? bare ?? '.' };
}

/**
 * The event of a patch, or undefined for a text that is no patch. Its paths are told from the session's directory: a path
 * that leaves it stays one that does, for the host to confine.
 */
function patchEvent(
  input: { readonly session_id: string; readonly cwd: string; readonly agent_id?: string | undefined; readonly tool_use_id?: string | undefined },
  payload: unknown,
  patch: string,
  folder = '.',
): TellEvent | undefined {
  const parsed = parsePatch(patch);
  if (!parsed.ok) return undefined;
  const from = (named: string): string => path.relative(input.cwd, path.resolve(input.cwd, folder, named)) || '.';
  const changes: FileChangeInput[] = parsed.changes.map((change) => ({
    ...change,
    path: from(change.path),
    ...(change.to === undefined ? {} : { to: from(change.to) }),
  }));
  return {
    ...identity(CODEX_SURFACE, 'PreToolUse', input, payload, { toolUseId: input.tool_use_id }),
    kind: 'before_action',
    action: 'edit',
    paths: [...new Set(changes.flatMap(({ path: file, to }) => (to === undefined ? [file] : [file, to])))],
    changes,
  };
}

/**
 * The event of a patch tool's call that `parsePatch` refuses: its files by name, with no changes, which the host says it
 * could not check. Undefined: it names no file.
 */
function unreadPatchEvent(input: z.infer<typeof patchCall>, payload: unknown): TellEvent | undefined {
  const paths = patchPaths(input.tool_input.command).map((named) => path.relative(input.cwd, path.resolve(input.cwd, named)) || '.');
  if (paths.length === 0) return undefined;
  return {
    ...identity(CODEX_SURFACE, 'PreToolUse', input, payload, { toolUseId: input.tool_use_id }),
    kind: 'before_action',
    action: 'edit',
    paths: [...new Set(paths)],
  };
}

/** The event a hook payload stands for, or undefined when the payload cannot be read or names another tool. */
export function toCodexEvent(eventName: CodexEventName, payload: unknown): TellEvent | undefined {
  if (eventName === 'SessionStart' || eventName === 'PreCompact' || eventName === 'Stop') {
    return sessionEvent(CODEX_SURFACE, eventName, payload);
  }
  if (eventName === 'PreToolUse') {
    const call = patchCall.safeParse(payload).data;
    if (call !== undefined) return patchEvent(call, payload, call.tool_input.command) ?? unreadPatchEvent(call, payload);
    const shell = shellLine.safeParse(payload).data;
    const applied = shell && patchOfCommand(shell.tool_input.command);
    const patched = shell && applied && patchEvent(shell, payload, applied.patch, applied.folder);
    if (patched !== undefined) return patched;
  }
  return commandEvent(CODEX_SURFACE, eventName, payload);
}

const blockOf: BlockOf = (verdict) => (room) => renderBlock(verdict, { maxChars: Math.min(room, CODEX_BLOCK_MAX_CHARS) });

/** The output around a message, or nothing for a message with no text. Codex limits the message, not the JSON. */
function output(render: Render, around: (message: string) => CodexHookOutput): string {
  const message = render(CODEX_BLOCK_MAX_CHARS);
  return message === '' ? '' : JSON.stringify(around(message));
}

/** Before a tool. It never allows: an explicit allow would bypass the user's own permission flow. */
function beforeTool(verdict: Verdict): string {
  if (verdict.kind === 'proceed') {
    return output(cutTo(passingContext(verdict)), (additionalContext) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext } }));
  }
  return output(blockOf(verdict), (permissionDecisionReason) => ({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason },
  }));
}

/** After a command the block is context and no decision: a decision would replace the command's own output. */
function afterCommand(verdict: Verdict): string {
  const said = afterCommandSaid(verdict, blockOf);
  return said === undefined ? '' : output(said, (additionalContext) => ({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext } }));
}

function atStop(verdict: Verdict): string {
  const said = stopSaid(verdict, blockOf);
  if (said === undefined) return '';
  return said.holds ? output(said.render, (reason) => ({ decision: 'block', reason })) : output(said.render, (systemMessage) => ({ systemMessage }));
}

/**
 * What the hook prints for the answer to one event, or nothing. `action` is that of the event: a command is never refused
 * before it runs (GUIDE-06). Around a tool and at Stop an unreachable host is no decision.
 */
export function codexOutput(eventName: CodexEventName, input: SessionOutputInput, action?: TellEvent['action']): string {
  if (eventName === 'SessionStart') {
    return output(sessionSaid(eventName, input, blockOf), (additionalContext) => ({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } }));
  }
  if (eventName === 'PreCompact') return output(sessionSaid(eventName, input, blockOf), (systemMessage) => ({ systemMessage }));
  if ('unreachable' in input) return '';
  if (eventName === 'Stop') return atStop(input);
  if (eventName === 'PostToolUse') return afterCommand(input);
  return action === 'command' ? '' : beforeTool(input);
}
