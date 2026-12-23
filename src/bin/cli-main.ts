/**
 * The body of the `gsd-atlas` command, with everything the real process supplies injected (IN-07, IN-09): the client is
 * composed on the first request, not at start, so `--help`, `--version`, a usage error and `init` never reach a Host,
 * read the user configuration or start the engine. Composition happens inside the same try block that reports a
 * failure as the CLI's own `error internal_error` line (exit code 2), and only what was composed is disposed.
 *
 * Signal exits (143, 130) are decided by `shutdown.ts`, outside the CLI's 0/1/2/3 table (QRY-04).
 */
import type { CliIo } from '../cli/index.ts';
import type { HostClient } from '../host-client/index.ts';
import type { ComposedSocketClient } from './compose.ts';
import { runHookCommand } from './hook-command.ts';
import type { HookCommandDeps } from './hook-command.ts';

export interface CliMainDeps {
  readonly argv: readonly string[];
  /** Builds the client. Called at most once, on the first request. */
  readonly compose: () => ComposedSocketClient;
  readonly runCli: (argv: readonly string[], io: CliIo) => Promise<number>;
  readonly version: () => string;
  readonly stdout: { write(text: string): unknown };
  readonly stderr: { write(text: string): unknown };
  readonly cwd: string;
  readonly init: NonNullable<CliIo['init']>;
  /** Standard input. Only the command hooks read it. */
  readonly stdin?: HookCommandDeps['stdin'];
  /** True when standard input and the stream the person reads are a terminal; `allow` refuses to run without one. */
  readonly isTTY?: boolean;
  /** True when standard output is a terminal; `profile confirm` refuses to run without one. */
  readonly stdoutIsTTY?: boolean;
  /** Asks one question on the terminal and resolves to the line typed; only `allow` asks. */
  readonly prompt?: (question: string) => Promise<string>;
  /** Told how to dispose whatever has been composed so far (signal handlers use it). Called once, before the command runs. */
  readonly installShutdown?: (dispose: () => Promise<void>) => void;
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Run the command; resolves to the process exit code (0/1/2/3 as the CLI decides, 2 for a failure outside it). */
export async function runCliMain(deps: CliMainDeps): Promise<number> {
  // The command hooks are answered before the CLI adapter: they use the hook adapter, which the CLI may not import.
  if (deps.argv[0] === 'hook') {
    return runHookCommand({
      event: deps.argv.slice(1).join(' '),
      stdin: deps.stdin ?? [],
      stdout: deps.stdout,
      stderr: deps.stderr,
      env: deps.init.env,
      home: deps.init.home,
      cwd: deps.cwd,
    });
  }
  let composed: ComposedSocketClient | undefined;
  const client: HostClient = {
    handle(request) {
      composed ??= deps.compose();
      return composed.client.handle(request);
    },
  };
  deps.installShutdown?.(() => composed?.dispose() ?? Promise.resolve());

  try {
    return await deps.runCli(deps.argv, {
      client,
      version: deps.version,
      stdout: deps.stdout,
      stderr: deps.stderr,
      cwd: deps.cwd,
      init: deps.init,
      ...(deps.isTTY === undefined ? {} : { isTTY: deps.isTTY }),
      ...(deps.stdoutIsTTY === undefined ? {} : { stdoutIsTTY: deps.stdoutIsTTY }),
      ...(deps.prompt === undefined ? {} : { prompt: deps.prompt }),
    });
  } catch (error) {
    deps.stderr.write(`gsd-atlas: error internal_error: ${reasonOf(error)}\n`);
    return 2;
  } finally {
    await composed?.dispose();
  }
}
