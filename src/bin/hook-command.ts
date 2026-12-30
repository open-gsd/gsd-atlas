/**
 * The command hooks of Claude Code (GUIDE-12, GUIDE-14, PROF-05) and of Codex (INTG-01, D-33; ADR 31 decision 8,
 * Proposed). Claude Code has two, `gsd-atlas hook session-start` and `hook pre-compact`. Codex runs command hooks only, so
 * each of its hooks is one `gsd-atlas hook codex <event>`. Each reads the hook payload on standard input, tells the
 * resident host, which it starts when none serves, and prints what the agent host takes for that event. They are here in
 * src/bin because they use the hook adapter, and the CLI adapter may not import another adapter.
 *
 * Their requests carry origin `hook` and never allow-build, so the host gives them no person's powers. Every failure
 * fails open: exit 0, and nothing on standard output that the agent host could read as a refusal.
 */
import { systemClock } from '../facts/index.ts';
import type { Clock } from '../facts/index.ts';
import { codexOutput, preCompactOutput, sessionStartOutput, toCodexEvent, toTellEvent } from '../hook-adapters/index.ts';
import type { ClaudeCodeEventName, CodexEventName, SessionOutputInput } from '../hook-adapters/index.ts';
import { HOOK_COMMAND_TIMEOUT_MS, PROTOCOL_VERSION, verdictSchema } from '../host-client/index.ts';
import type { Envelope, TellEvent } from '../host-client/index.ts';
import { HOOK_MAX_BODY_BYTES, appendOutage } from '../host-transport/index.ts';
import type { OutageReason } from '../host-transport/index.ts';
import { composeSocketClient, residentHostPaths } from './compose.ts';

export interface HookCommandDeps {
  /** The words after `hook`, as typed. */
  readonly event: string;
  readonly stdin: AsyncIterable<string | Uint8Array> | Iterable<string | Uint8Array>;
  readonly stdout: { write(text: string): unknown };
  readonly stderr: { write(text: string): unknown };
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly home: string;
  readonly cwd: string;
  /** Times the bound on the whole command. Default: the system clock. */
  readonly clock?: Pick<Clock, 'after'>;
  /** TEST HOOK. Start a resident host. Default: the detached launcher. */
  readonly launch?: () => Promise<void>;
}

interface Hook {
  /** The event a payload of this hook stands for, or undefined when it can not be read. */
  readonly read: (payload: unknown) => TellEvent | undefined;
  /** What is printed for an answer to an event with `action`. An empty text prints nothing. */
  readonly print: (input: SessionOutputInput, action?: TellEvent['action']) => string;
  /** The largest payload that is read. */
  readonly maxBytes: number;
}

/**
 * The payload of a Codex command hook holds the output of a command whole, and only the call it is of is sent on. So more
 * is read than is ever sent, or a long output would leave its command unlooked at.
 */
const CODEX_PAYLOAD_MAX_BYTES = 8 * HOOK_MAX_BODY_BYTES;

const claudeHook = (name: ClaudeCodeEventName, print: (input: SessionOutputInput) => string): Hook => ({
  read: (payload) => toTellEvent(name, payload),
  print,
  maxBytes: HOOK_MAX_BODY_BYTES,
});

const codexHook = (name: CodexEventName): Hook => ({
  read: (payload) => toCodexEvent(name, payload),
  print: (input, action) => codexOutput(name, input, action),
  maxBytes: CODEX_PAYLOAD_MAX_BYTES,
});

/** The words after `hook`. The first word chooses the group. Codex's words are written into its settings by `init`. */
const HOOKS: ReadonlyMap<string, Hook> = new Map([
  ['session-start', claudeHook('SessionStart', sessionStartOutput)],
  ['pre-compact', claudeHook('PreCompact', preCompactOutput)],
  ['codex pre-tool-use', codexHook('PreToolUse')],
  ['codex post-tool-use', codexHook('PostToolUse')],
  ['codex stop', codexHook('Stop')],
  ['codex session-start', codexHook('SessionStart')],
  ['codex pre-compact', codexHook('PreCompact')],
]);

const TIMED_OUT = Symbol('timed out');

/** The payload on standard input, or undefined when it is not JSON, is too large or can not be read. */
async function readPayload(stdin: HookCommandDeps['stdin'], maxBytes: number): Promise<unknown> {
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of stdin) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > maxBytes) return undefined;
      chunks.push(bytes);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

function tell(deps: HookCommandDeps, event: TellEvent): Promise<Envelope> {
  const { client } = composeSocketClient({
    cwd: deps.cwd,
    env: deps.env,
    home: deps.home,
    origin: 'hook',
    allowBuild: false,
    ...(deps.launch === undefined ? {} : { launch: deps.launch }),
  });
  return client.handle({ protocol: PROTOCOL_VERSION, kind: 'tell', args: event });
}

/** Run one command hook. It always resolves to exit code 0: a hook of Atlas never stops the agent. */
export async function runHookCommand(deps: HookCommandDeps): Promise<number> {
  const note = (message: string): void => {
    deps.stderr.write(`gsd-atlas: warning ${message}\n`);
  };
  const hook = HOOKS.get(deps.event);
  if (hook === undefined) {
    note('unknown_hook: the command hooks are "hook session-start", "hook pre-compact" and "hook codex <pre-tool-use | post-tool-use | stop | session-start | pre-compact>".');
    return 0;
  }

  const clock = deps.clock ?? systemClock;
  let cancel = (): void => {};
  // One bound over reading the payload and the host's answer. It is cancelled when the answer comes first.
  const expired = new Promise<typeof TIMED_OUT>((resolve) => {
    cancel = clock.after(HOOK_COMMAND_TIMEOUT_MS, () => resolve(TIMED_OUT));
  });
  let event: TellEvent | undefined;
  const print = (input: SessionOutputInput): void => {
    const output = hook.print(input, event?.action);
    if (output !== '') deps.stdout.write(`${output}\n`);
  };
  /** Say that Atlas is unreachable. `record` is the outage to log, when no client has logged it. */
  const unreachable = (why: string, record?: OutageReason): void => {
    if (record !== undefined) appendOutage(residentHostPaths(deps.env, deps.home), { surface: 'hook', reason: record });
    print({ unreachable: why });
  };

  try {
    const payload = await Promise.race([readPayload(deps.stdin, hook.maxBytes), expired]);
    event = payload === TIMED_OUT ? undefined : hook.read(payload);
    if (event === undefined) {
      note('hook_payload_unreadable: standard input did not contain the payload of this hook. Thus Atlas got no event.');
      return 0;
    }
    const answer = await Promise.race([tell(deps, event), expired]);
    if (answer === TIMED_OUT) {
      // The client is still waiting, so only this command knows.
      unreachable('timeout', 'timeout');
      return 0;
    }
    // The reply is whatever answered on the socket, so it may not be an envelope at all.
    const reply = answer as Partial<Envelope> | null;
    const verdict = reply?.ok === true ? verdictSchema.safeParse(reply.data) : undefined;
    if (verdict?.success === true) {
      print(verdict.data);
      return 0;
    }
    const code = reply?.diagnostics?.[0]?.code;
    // A session outside a repository has nothing to be told, and Atlas did not fail.
    if (code === 'unknown_worktree') return 0;
    // The socket client has already logged a host it could not reach.
    unreachable(code ?? 'bad_response', code === 'host_unreachable' ? undefined : 'bad_response');
  } catch {
    unreachable('internal_error');
  } finally {
    cancel();
  }
  return 0;
}
