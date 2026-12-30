import { diagnostic } from '../facts/index.ts';
import type { Diagnostic } from '../facts/index.ts';

/** Default stdout cap: 16 MiB. */
export const DEFAULT_MAX_STDOUT_BYTES = 16 * 1024 * 1024;
/** Default stderr cap: 1 MiB. */
export const DEFAULT_MAX_STDERR_BYTES = 1024 * 1024;

/** Diagnostic codes the runner emits. */
export const COMMAND_CODES = {
  denied: 'command_denied',
  shimRejected: 'shim_rejected',
  spawnFailed: 'spawn_failed',
  outputCapExceeded: 'output_cap_exceeded',
  timeout: 'timeout',
  stopped: 'stopped',
} as const;

/** One chunk of batched stdin. */
export type StdinChunk = string | Uint8Array;

/** Everything the child may be fed on stdin: one string, one byte array, or an async stream of either. */
export type StdinSource = StdinChunk | AsyncIterable<StdinChunk>;

/**
 * What to run. An argument ARRAY plus an optional built-in id; it is never joined into a shell string,
 * never parsed by a shell, and never run through a `.cmd`/`.bat`/npm shim (D-11, FND-06).
 *
 * Providers build specs and never see policy: whether a spec may start is decided only inside the
 * runner (`decide`), from the spec, the run context and user-level permissions.
 */
export interface CommandSpec {
  /** A bare name (resolved on PATH) or an absolute path. */
  readonly executable: string;
  /** Arguments, one array element per argument. Passed to the child unchanged. */
  readonly args: readonly string[];
  /**
   * Names the first-party built-in this spec claims to be (`git`, or the id of a {@link BuiltinShape} the composition
   * root injected, such as `typescript-resolver`). The runner verifies the claim: a shape is consulted only when the
   * spec claims its id, and a spec that matches no entry is denied.
   */
  readonly builtinId?: string;
  /** Overlaid on the inherited environment after the denylist is applied (see `scrubEnv`). */
  readonly env?: Readonly<Record<string, string>>;
  readonly cwd?: string;
  /** Batched stdin: written in full (honouring backpressure), then closed. */
  readonly stdin?: StdinSource;
  /**
   * Kills the child with SIGKILL when exceeded. Absent means no wall-clock limit: plan 01-09 asks for a
   * 60 s default, which is held back until a human confirms that value (see the plan summary).
   */
  readonly timeoutMs?: number;
  /** Exceeding this kills the child and marks the result truncated. Default {@link DEFAULT_MAX_STDOUT_BYTES}. */
  readonly maxStdoutBytes?: number;
  /** Exceeding this truncates stderr without killing the child. Default {@link DEFAULT_MAX_STDERR_BYTES}. */
  readonly maxStderrBytes?: number;
  /**
   * For `stream()` only: how many bytes of stdout may wait for the caller. Past it the runner stops reading the pipe, so
   * the child waits at its next write; it reads again when half of it is left. At most one chunk of the pipe more is held.
   * The caller of such a stream must read it to its end or `kill()` it: with output left untaken, the child and `result`
   * wait, and `result` settles only once the runner could reach the end of the output. Leaving a `for await` over its
   * stdout kills the child and drops what was not taken. A `timeoutMs` also counts the time the child waits for the
   * caller, but a child that has ended is not timed out because its output waits.
   * Absent, or not a positive finite number: stdout is read as it comes and `result` needs no reader. `run()` and the
   * permission rule take no notice of it.
   */
  readonly maxUnreadBytes?: number;
}

/** Per-call context. Repo identity comes from the caller (the host), never from repo contents. */
export interface RunContext {
  /** Canonical absolute path of the repo this run is on behalf of; the key of `permissions.commands` entries. */
  readonly repo?: string;
  /** Parent environment to inherit for this call; defaults to the runner's own. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Ends the call when raised: a running child is killed at once, and one raised before the call starts none. */
  readonly signal?: AbortSignal;
}

export interface CommandResult {
  /** True only for a normal exit with code 0 that was neither denied, timed out, nor truncated by the stdout cap. */
  readonly ok: boolean;
  /** Null when the child was killed, never started, or was denied. */
  readonly exitCode: number | null;
  readonly signal: string | null;
  /** Captured stdout (empty for `stream()`, whose bytes are delivered through the iterable). */
  readonly stdout: Uint8Array;
  readonly stderr: Uint8Array;
  /** True when stdout or stderr hit its cap. */
  readonly truncated: boolean;
  readonly timedOut: boolean;
  /** Present when the call's signal ended the run, or was raised before it and nothing was started. */
  readonly stopped?: true;
  /** Present when the runner refused to start the spec. Nothing was started. */
  readonly denied?: Diagnostic;
  /** Present when the process could not be started or the executable could not be resolved. */
  readonly spawnError?: Diagnostic;
  /** Every diagnostic for this run (denial, spawn error, timeout, cap). */
  readonly diagnostics: readonly Diagnostic[];
}

export interface CommandStream {
  /** Stdout as it arrives. Ends when the child's stdout closes. See {@link CommandSpec.maxUnreadBytes} for a bounded one. */
  readonly stdout: AsyncIterable<Uint8Array>;
  readonly result: Promise<CommandResult>;
  /** Kills the child (SIGKILL). Safe to call repeatedly or after exit. */
  kill(): void;
}

export interface CommandRunner {
  run(spec: CommandSpec, ctx?: RunContext): Promise<CommandResult>;
  stream(spec: CommandSpec, ctx?: RunContext): CommandStream;
}

/** The outcome of the permission rule. */
export type Decision =
  | { readonly allowed: true; readonly via: 'builtin'; readonly builtinId: string }
  | { readonly allowed: true; readonly via: 'user' }
  | { readonly allowed: false; readonly diagnostic: Diagnostic };

/** User-level permissions (`permissions.commands` in `~/.config/gsd-atlas/config.json`), injected by the caller. */
export interface UserPermissions {
  readonly allow: ReadonlyArray<{
    /** Canonical absolute repo path; compared exactly to `RunContext.repo`. */
    readonly repo: string;
    /** Compared exactly to `CommandSpec.executable`. */
    readonly executable: string;
    /** When present, the spec's arguments must start with exactly these. */
    readonly argsPrefix?: readonly string[];
    /**
     * When present (64 lower-case hex characters), the entry binds to ONE exact command: the sha256 of the
     * canonical command (executable, arguments, working directory relative to the repository), see `hash.ts`.
     * It can only narrow a match; `argsPrefix`, when also present, must match too (D-15).
     */
    readonly sha256?: string;
  }>;
}

/** One argument position of a {@link BuiltinShape}: an exact string, or a regular expression matched against the whole argument. */
export type BuiltinArgShape = { readonly literal: string } | { readonly pattern: string };

/**
 * An exact shape for one first-party, non-git built-in (plan 03-19). Built by the composition root and injected into
 * `decide` and the runners; never module state and never derived from repository data. A spec matches only when it
 * claims `id`, runs `executable` (exact string), has exactly these `args` in this order, and sets only the `env` keys
 * listed here with values matching the listed pattern sources (anchored to the whole value).
 */
export interface BuiltinShape {
  readonly id: string;
  readonly executable: string;
  readonly args: readonly BuiltinArgShape[];
  /** Allowed environment key to the source of the regular expression its value must match in full. */
  readonly env: Readonly<Record<string, string>>;
}

/** The permission rule as a function; the real runner and the recording fake both take one. */
export type DecideFn = (spec: CommandSpec, ctx: RunContext) => Decision;

const NO_BYTES: Uint8Array = new Uint8Array(0);

/** A result for a run that never produced output: everything empty, `ok` false unless overridden. */
export function emptyResult(overrides: Partial<CommandResult> = {}): CommandResult {
  return {
    ok: false,
    exitCode: null,
    signal: null,
    stdout: NO_BYTES,
    stderr: NO_BYTES,
    truncated: false,
    timedOut: false,
    diagnostics: [],
    ...overrides,
  };
}

/** The result of a refused spec: nothing was started. */
export function deniedResult(denied: Diagnostic): CommandResult {
  return emptyResult({ denied, diagnostics: [denied] });
}

export const stoppedDiagnostic = (executable: string): Diagnostic =>
  diagnostic(COMMAND_CODES.stopped, 'error', `${executable} was stopped: its call was ended`, executable);

/** The result of a run whose signal was raised before it: nothing was started. */
export function stoppedResult(executable: string): CommandResult {
  return emptyResult({ stopped: true, diagnostics: [stoppedDiagnostic(executable)] });
}

/** The result of a spec that could not be started (resolution failure or a spawn error). */
export function spawnErrorResult(spawnError: Diagnostic): CommandResult {
  return emptyResult({ spawnError, diagnostics: [spawnError] });
}
