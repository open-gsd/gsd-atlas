/**
 * The command hooks of Claude Code (GUIDE-12, GUIDE-14, PROF-05; ADR 31 decision 8, Proposed): `gsd-atlas hook
 * session-start` and `gsd-atlas hook pre-compact`. Each reads the hook payload on standard input, tells the resident
 * host, which it starts when none serves, and prints what Claude Code takes for that event. They are here in src/bin
 * because they use the hook adapter, and the CLI adapter may not import another adapter.
 *
 * Their requests carry origin `hook` and never allow-build, so the host gives them no person's powers. Every failure
 * fails open: exit 0, and nothing on standard output that Claude Code could read as a refusal.
 */
import { systemClock } from '../facts/index.ts';
import type { Clock } from '../facts/index.ts';
import { preCompactOutput, sessionStartOutput, toTellEvent } from '../hook-adapters/index.ts';
import type { ClaudeCodeEventName, SessionOutputInput } from '../hook-adapters/index.ts';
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
  readonly name: ClaudeCodeEventName;
  readonly print: (input: SessionOutputInput) => string;
}

const HOOKS: ReadonlyMap<string, Hook> = new Map([
  ['session-start', { name: 'SessionStart', print: sessionStartOutput }],
  ['pre-compact', { name: 'PreCompact', print: preCompactOutput }],
]);

const TIMED_OUT = Symbol('timed out');

/** The payload on standard input, or undefined when it is not JSON, is too large or can not be read. */
async function readPayload(stdin: HookCommandDeps['stdin']): Promise<unknown> {
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of stdin) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > HOOK_MAX_BODY_BYTES) return undefined;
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
    note('unknown_hook: the command hooks are "hook session-start" and "hook pre-compact".');
    return 0;
  }

  const clock = deps.clock ?? systemClock;
  let cancel = (): void => {};
  // One bound over reading the payload and the host's answer. It is cancelled when the answer comes first.
  const expired = new Promise<typeof TIMED_OUT>((resolve) => {
    cancel = clock.after(HOOK_COMMAND_TIMEOUT_MS, () => resolve(TIMED_OUT));
  });
  const print = (input: SessionOutputInput): void => {
    deps.stdout.write(`${hook.print(input)}\n`);
  };
  /** Say that Atlas is unreachable. `record` is the outage to log, when no client has logged it. */
  const unreachable = (why: string, record?: OutageReason): void => {
    if (record !== undefined) appendOutage(residentHostPaths(deps.env, deps.home), { surface: 'hook', reason: record });
    print({ unreachable: why });
  };

  try {
    const payload = await Promise.race([readPayload(deps.stdin), expired]);
    const event = payload === TIMED_OUT ? undefined : toTellEvent(hook.name, payload);
    if (event === undefined) {
      note('hook_payload_unreadable: standard input did not hold this hook\'s payload, so nothing was asked.');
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
