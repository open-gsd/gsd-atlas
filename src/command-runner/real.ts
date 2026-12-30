/**
 * The real CommandRunner adapter, and the only file in the repository allowed to import
 * `node:child_process` (FND-06; the boundary lint enforces it).
 *
 * Every run goes: decide -> resolve executable -> spawn with `shell: false` and an argument array.
 * A denied or unresolvable spec starts nothing. Failures to start are results, never exceptions.
 *
 * Limits: a spec's `timeoutMs` ends the child with SIGKILL (diagnostic `timeout`; `run()` applies
 * {@link DEFAULT_RUN_TIMEOUT_MS} to a spec that sets none, `stream()` never does); stdout past its cap
 * ends it too (diagnostic `output_cap_exceeded`, error); stderr past its cap is truncated and the child
 * keeps running (`output_cap_exceeded`, warning). A streamed spec with `maxUnreadBytes` also bounds what waits for the
 * reader: the runner pauses the stdout pipe, never the process, so it works the same on every system.
 *
 * One thing starts outside that path: {@link launchDetached}, for the resident host launcher shape and nothing else.
 */
import { spawn } from 'node:child_process';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import path from 'node:path';
import type { Writable } from 'node:stream';
import { diagnostic } from '../facts/index.ts';
import type { Diagnostic } from '../facts/index.ts';
import { hostLauncherShape, matchShape } from './builtins.ts';
import { decide as defaultDecide } from './decide.ts';
import { minimalEnv, scrubEnv } from './env.ts';
import { resolveExecutable } from './exec-resolve.ts';
import {
  COMMAND_CODES,
  DEFAULT_MAX_STDERR_BYTES,
  DEFAULT_MAX_STDOUT_BYTES,
  deniedResult,
  emptyResult,
  spawnErrorResult,
  stoppedDiagnostic,
  stoppedResult,
} from './spec.ts';
import type {
  BuiltinShape,
  CommandResult,
  CommandRunner,
  CommandSpec,
  CommandStream,
  DecideFn,
  RunContext,
  StdinChunk,
  StdinSource,
  UserPermissions,
} from './spec.ts';

export interface RealRunnerOptions {
  /** The permission rule. Defaults to {@link defaultDecide} with `user`. Tests inject narrower or wider rules. */
  readonly decide?: DecideFn;
  /** User-level permissions for the default rule. Read from user config by the composition root, never from a repo. */
  readonly user?: UserPermissions;
  /**
   * The exact shapes of the non-git built-ins (the compiler worker, plan 03-19), built by the composition root and passed
   * to the default rule. Absent means none: the runner then behaves exactly as before. Ignored when `decide` is given.
   */
  readonly builtinShapes?: readonly BuiltinShape[];
  /** The parent environment children inherit (minus the denylist). Defaults to `process.env`. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Defaults to `process.platform`. */
  readonly platform?: NodeJS.Platform;
  /**
   * Test override of the limit `run()` applies to a spec without `timeoutMs`; defaults to
   * {@link DEFAULT_RUN_TIMEOUT_MS}. Must be a positive finite number, else `createRealRunner` throws a RangeError.
   */
  readonly defaultTimeoutMs?: number;
}

/**
 * The limit `run()` applies to a spec that sets no `timeoutMs` (WR-07). Value: `runner.defaultTimeoutMs` in
 * 02-CONSTANTS.md, "Addendum 2026-10-17" (Addendum status: Approved 2026-10-17, by the user). It equals the approved
 * `git.timeoutMs`. `stream()` never gets it, and an explicit `timeoutMs` always wins.
 */
export const DEFAULT_RUN_TIMEOUT_MS = 60000;

/** After a kill, how long to wait for the child's pipes to close before abandoning them (a grandchild may hold them open). */
const PIPE_GRACE_MS = 1000;

/** How a bounded queue holds back the pipe that feeds it. */
interface Bound {
  readonly maxBytes: number;
  pause(): void;
  resume(): void;
  /** The consumer left the loop: nobody will take what is still to come. */
  abandon(): void;
}

/** An async queue of byte chunks that backs `CommandStream.stdout`. */
class ByteQueue implements AsyncIterable<Uint8Array> {
  private items: Uint8Array[] = [];
  private waiters: Array<(r: IteratorResult<Uint8Array>) => void> = [];
  private ended = false;
  private abandoned = false;
  /** The bytes of `items`, kept as a sum so that many parts cost no more to count than one. */
  private held = 0;
  private readonly bound: Bound | undefined;

  constructor(bound?: Bound) {
    this.bound = bound;
  }

  push(chunk: Uint8Array): void {
    if (this.abandoned) return;
    const waiter = this.waiters.shift();
    if (waiter !== undefined) {
      waiter({ value: chunk, done: false });
      return;
    }
    this.items.push(chunk);
    this.held += chunk.length;
    if (this.bound !== undefined && this.held > this.bound.maxBytes) this.bound.pause();
  }

  /** Bytes delivered by the child but not yet taken by the consumer. */
  get bufferedBytes(): number {
    return this.held;
  }

  end(): void {
    this.ended = true;
    for (const waiter of this.waiters.splice(0)) waiter({ value: undefined, done: true });
  }

  [Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
    return {
      next: (): Promise<IteratorResult<Uint8Array>> => {
        const item = this.items.shift();
        if (item !== undefined) {
          this.held -= item.length;
          if (this.bound !== undefined && this.held <= this.bound.maxBytes / 2) this.bound.resume();
          return Promise.resolve({ value: item, done: false });
        }
        if (this.ended) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => this.waiters.push(resolve));
      },
      return: (): Promise<IteratorResult<Uint8Array>> => {
        this.items = [];
        this.held = 0;
        if (this.bound !== undefined) {
          this.abandoned = true;
          this.bound.abandon();
        }
        return Promise.resolve({ value: undefined, done: true });
      },
    };
  }
}

/**
 * Stdout bytes the real runner holds for a stream that its consumer has not read yet, or `undefined` when the stream is
 * not one this runner produced. For tests: a long-lived worker must not pile output up here between round trips.
 */
export function bufferedStdoutBytes(stream: CommandStream): number | undefined {
  return stream.stdout instanceof ByteQueue ? stream.stdout.bufferedBytes : undefined;
}

/** Writes one chunk, waiting for `drain`. Resolves false when the child is gone (EPIPE and friends). */
function writeChunk(w: Writable, chunk: StdinChunk): Promise<boolean> {
  return new Promise((resolve) => {
    if (w.destroyed || w.writableEnded) {
      resolve(false);
      return;
    }
    const done = (ok: boolean): void => {
      w.off('drain', onDrain);
      w.off('close', onGone);
      w.off('error', onGone);
      resolve(ok);
    };
    const onDrain = (): void => done(true);
    const onGone = (): void => done(false);
    w.once('drain', onDrain);
    w.once('close', onGone);
    w.once('error', onGone);
    if (w.write(chunk)) done(true);
  });
}

/** Feeds stdin in full and closes it. A child that exits early is not an error. */
async function feedStdin(w: Writable, source: StdinSource | undefined): Promise<void> {
  w.on('error', () => {});
  try {
    if (source === undefined) {
      w.end();
      return;
    }
    if (typeof source === 'string' || source instanceof Uint8Array) {
      await writeChunk(w, source);
    } else {
      for await (const chunk of source) {
        if (!(await writeChunk(w, chunk))) break;
      }
    }
    if (!w.destroyed) w.end();
  } catch {
    w.destroy();
  }
}

const settled = (result: CommandResult): CommandStream => ({
  stdout: (async function* (): AsyncGenerator<Uint8Array> {})(),
  result: Promise.resolve(result),
  kill: () => {},
});

export function createRealRunner(opts: RealRunnerOptions = {}): CommandRunner {
  const platform = opts.platform ?? process.platform;
  const rule: DecideFn = opts.decide ?? ((spec, ctx) => defaultDecide(spec, ctx, opts.user, opts.builtinShapes));
  const defaultTimeoutMs = opts.defaultTimeoutMs ?? DEFAULT_RUN_TIMEOUT_MS;
  if (!Number.isFinite(defaultTimeoutMs) || defaultTimeoutMs <= 0) {
    throw new RangeError(`defaultTimeoutMs must be a positive finite number, got ${String(defaultTimeoutMs)}`);
  }

  function start(spec: CommandSpec, ctx: RunContext, streaming: boolean): CommandStream {
    const decision = rule(spec, ctx);
    if (!decision.allowed) return settled(deniedResult(decision.diagnostic));
    const { signal } = ctx;
    if (signal?.aborted === true) return settled(stoppedResult(spec.executable));

    const parentEnv = ctx.env ?? opts.env ?? process.env;
    const scrubbed = scrubEnv(parentEnv, spec.env);
    const resolved = resolveExecutable(spec.executable, { platform, env: scrubbed });
    if (!resolved.ok) return settled(spawnErrorResult(resolved.diagnostic));
    // A shape-matched built-in (the compiler worker) runs repository-influenced JavaScript, so it gets a minimal
    // environment instead of the denylist-scrubbed inherited one (T-03-192); git keeps the scrubbed environment.
    const shaped = decision.via === 'builtin' && opts.builtinShapes?.some((s) => s.id === decision.builtinId) === true;
    const childEnv = shaped ? minimalEnv(parentEnv, spec.env) : scrubbed;

    let child: ChildProcess;
    try {
      child = spawn(resolved.path, [...spec.args], {
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        cwd: spec.cwd,
        env: childEnv,
      });
    } catch (error) {
      return settled(spawnErrorResult(diagnostic(COMMAND_CODES.spawnFailed, 'error', errorText(error), spec.executable)));
    }
    const { stdin, stdout, stderr } = child;
    if (stdin === null || stdout === null || stderr === null) {
      child.kill('SIGKILL');
      return settled(spawnErrorResult(diagnostic(COMMAND_CODES.spawnFailed, 'error', 'child stdio was not piped', spec.executable)));
    }

    const maxOut = spec.maxStdoutBytes ?? DEFAULT_MAX_STDOUT_BYTES;
    const maxErr = spec.maxStderrBytes ?? DEFAULT_MAX_STDERR_BYTES;
    const unreadBound =
      spec.maxUnreadBytes !== undefined && Number.isFinite(spec.maxUnreadBytes) && spec.maxUnreadBytes > 0 ? spec.maxUnreadBytes : undefined;
    /** Set by kill(): from then on the pipe is drained, so that it can close. */
    let killing = false;
    const queue = streaming
      ? new ByteQueue(
          unreadBound === undefined
            ? undefined
            : {
                maxBytes: unreadBound,
                pause: () => {
                  if (!killing) stdout.pause();
                },
                resume: () => {
                  if (stdout.isPaused()) stdout.resume();
                },
                abandon: () => kill(),
              },
        )
      : undefined;
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    const diagnostics: Diagnostic[] = [];
    let outBytes = 0;
    let errBytes = 0;
    let outCapped = false;
    let errCapped = false;
    let timedOut = false;
    let stopped = false;
    let spawned = false;
    let finished = false;
    let timer: NodeJS.Timeout | undefined;
    let grace: NodeJS.Timeout | undefined;
    let resolveResult: (r: CommandResult) => void = () => {};
    const result = new Promise<CommandResult>((resolve) => {
      resolveResult = resolve;
    });

    const finish = (exitCode: number | null, killedBy: NodeJS.Signals | null, spawnError?: Diagnostic): void => {
      if (finished) return;
      finished = true;
      if (timer !== undefined) clearTimeout(timer);
      if (grace !== undefined) clearTimeout(grace);
      signal?.removeEventListener('abort', stop);
      queue?.end();
      if (spawnError !== undefined) {
        resolveResult(spawnErrorResult(spawnError));
        return;
      }
      resolveResult(
        emptyResult({
          ok: exitCode === 0 && killedBy === null && !timedOut && !outCapped && !stopped,
          exitCode,
          signal: killedBy,
          stdout: new Uint8Array(Buffer.concat(outChunks)),
          stderr: new Uint8Array(Buffer.concat(errChunks)),
          truncated: outCapped || errCapped,
          timedOut,
          ...(stopped ? { stopped } : {}),
          diagnostics,
        }),
      );
    };

    const kill = (): void => {
      if (finished) return;
      killing = true;
      // A paused pipe would never report its end.
      if (stdout.isPaused()) stdout.resume();
      child.kill('SIGKILL');
      grace ??= setTimeout(() => {
        // A grandchild can keep the pipes open after the direct child is gone; stop waiting for them.
        stdout.destroy();
        stderr.destroy();
        finish(null, 'SIGKILL');
      }, PIPE_GRACE_MS);
    };

    /** The call's signal was raised while the child ran. */
    const stop = (): void => {
      if (finished) return;
      stopped = true;
      diagnostics.push(stoppedDiagnostic(spec.executable));
      kill();
    };
    signal?.addEventListener('abort', stop, { once: true });

    child.on('spawn', () => {
      spawned = true;
    });
    child.on('error', (error) => {
      if (!spawned) finish(null, null, diagnostic(COMMAND_CODES.spawnFailed, 'error', errorText(error), spec.executable));
    });
    child.on('close', (code, signal) => finish(code, signal));

    stdout.on('data', (chunk: Buffer) => {
      if (outCapped) return;
      const room = maxOut - outBytes;
      const part = chunk.length > room ? chunk.subarray(0, Math.max(room, 0)) : chunk;
      if (part.length > 0) {
        outBytes += part.length;
        if (queue !== undefined) queue.push(new Uint8Array(part));
        else outChunks.push(part);
      }
      if (chunk.length > room) {
        outCapped = true;
        diagnostics.push(
          diagnostic(COMMAND_CODES.outputCapExceeded, 'error', `stdout exceeded ${maxOut} bytes; the command was stopped`, spec.executable),
        );
        kill();
      }
    });
    stderr.on('data', (chunk: Buffer) => {
      if (errCapped) return;
      const room = maxErr - errBytes;
      const part = chunk.length > room ? chunk.subarray(0, Math.max(room, 0)) : chunk;
      if (part.length > 0) {
        errBytes += part.length;
        errChunks.push(part);
      }
      if (chunk.length > room) {
        errCapped = true;
        diagnostics.push(
          diagnostic(COMMAND_CODES.outputCapExceeded, 'warning', `stderr exceeded ${maxErr} bytes and was truncated`, spec.executable),
        );
      }
    });

    // A streamed child is long-lived by design (no deadline); a run with no limit of its own gets the default.
    // A `timeoutMs` that is not a positive finite number is no timeout at all, so it gets the default too.
    const own = spec.timeoutMs !== undefined && Number.isFinite(spec.timeoutMs) && spec.timeoutMs > 0 ? spec.timeoutMs : undefined;
    const limit = own ?? (streaming ? undefined : defaultTimeoutMs);
    if (limit !== undefined) {
      timer = setTimeout(() => {
        // Only a bounded stream is ever paused. Its child may have ended long ago and only the reader be missing.
        if (stdout.isPaused() && (child.exitCode !== null || child.signalCode !== null)) return;
        timedOut = true;
        diagnostics.push(
          diagnostic(COMMAND_CODES.timeout, 'error', `${spec.executable} was stopped after ${limit} ms`, spec.executable),
        );
        kill();
      }, limit);
    }

    void feedStdin(stdin, spec.stdin);

    return {
      stdout: queue ?? (async function* (): AsyncGenerator<Uint8Array> {})(),
      result,
      kill,
    };
  }

  return {
    run: (spec, ctx) => start(spec, ctx ?? {}, false).result,
    stream: (spec, ctx) => start(spec, ctx ?? {}, true),
  };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** What {@link launchDetached} needs of a child process. */
export interface DetachedChild {
  readonly pid?: number | undefined;
  once(event: 'spawn', listener: () => void): unknown;
  once(event: 'error', listener: (error: Error) => void): unknown;
  unref(): void;
}

/** The part of `spawn` the launcher uses. */
export type DetachedSpawn = (command: string, args: readonly string[], options: SpawnOptions) => DetachedChild;

export interface LaunchOptions {
  /** Defaults to `spawn`. Tests record the call; it only ever receives the validated launcher command. */
  readonly spawn?: DetachedSpawn;
  /** The parent environment the host inherits from (scrubbed as below). Defaults to `process.env`. */
  readonly env?: Readonly<Record<string, string | undefined>>;
}

/** A started launch is `ok` and carries the pid; a refused or failed one is the runner's usual result and has none. */
export interface LaunchResult extends CommandResult {
  readonly pid?: number;
}

/** Variables that make Node or the dynamic loader run other code. The host is shared by every client, so it gets none. */
const LOADS_CODE = /^(NODE_OPTIONS|NODE_PATH|LD_.*|DYLD_.*)$/i;

/** The one command a launcher value describes: literal arguments and no environment key, otherwise `undefined`. */
function launcherSpec(launcher: BuiltinShape): CommandSpec | undefined {
  if (Object.keys(launcher.env).length > 0) return undefined;
  const args: string[] = [];
  for (const arg of launcher.args) {
    if (!('literal' in arg)) return undefined;
    args.push(arg.literal);
  }
  return { executable: launcher.executable, args, builtinId: launcher.id };
}

/**
 * Starts the resident host detached: no pipes, its own process group, not holding the caller open. The runner checks
 * the launcher against its own `hostLauncherShape` for the running Node binary, so the caller chooses the entry file
 * and nothing else. This is not a general long-lived start.
 */
export function launchDetached(launcher: BuiltinShape, options: LaunchOptions = {}): Promise<LaunchResult> {
  const spec = launcherSpec(launcher);
  const entryPath = spec?.args[0];
  if (
    spec === undefined ||
    entryPath === undefined ||
    !path.isAbsolute(entryPath) ||
    !matchShape(hostLauncherShape({ nodePath: process.execPath, entryPath }), spec)
  ) {
    const message = `${launcher.executable} was not started: only the resident host launcher may start a detached process`;
    return Promise.resolve(deniedResult(diagnostic(COMMAND_CODES.denied, 'error', message, launcher.executable)));
  }

  const failed = (error: unknown): LaunchResult =>
    spawnErrorResult(diagnostic(COMMAND_CODES.spawnFailed, 'error', errorText(error), spec.executable));
  const env = scrubEnv(options.env ?? process.env);
  for (const name of Object.keys(env)) {
    if (LOADS_CODE.test(name)) delete env[name];
  }
  const spawnHost: DetachedSpawn = options.spawn ?? spawn;

  return new Promise((resolve) => {
    try {
      const child = spawnHost(spec.executable, spec.args, {
        detached: true,
        stdio: 'ignore',
        shell: false,
        windowsHide: true,
        // Not the caller's directory: a long-lived host must not hold one client's repository open.
        cwd: path.dirname(entryPath),
        env,
      });
      child.once('error', (error) => resolve(failed(error)));
      child.once('spawn', () => {
        child.unref();
        resolve({ ...emptyResult({ ok: true }), ...(child.pid === undefined ? {} : { pid: child.pid }) });
      });
    } catch (error) {
      resolve(failed(error));
    }
  });
}
