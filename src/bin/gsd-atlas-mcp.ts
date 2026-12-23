#!/usr/bin/env node
/**
 * The `gsd-atlas-mcp` command: a stateless MCP server on stdio (HST-01). The first import is the MCP shim, whose own
 * first import is the stdout guard, so the guard runs before any other module code (research Pitfall 8). Nothing is
 * composed before the first tool call, so `initialize` and `tools/list` are answered before any host, tenant, store,
 * watcher or grammar exists.
 *
 * Tool calls go to the resident host over its socket (FOUND-04), which is launched detached when none serves and
 * stays for other clients when this server ends. A server started with `--allow-build`, and one on Windows, where the
 * host has no socket yet, composes its own Host in process; that Host is closed, with its workers, when input ends or
 * on the first SIGTERM or SIGINT (exit 143 or 130; a second signal exits at once), so a client that terminates the
 * server by signal leaves no dirty sentinel, no held lease and no uncheckpointed WAL behind (IN-07).
 *
 * The one flag is `--allow-build` (D-15, SEC-02). This is the MCP origin: the Host that serves it never records an
 * approval and, unless the person who started the server passed the flag, never runs a command from the user's
 * permission list.
 */
import { protocolStdout, runMcpShim } from '../mcp-shim/index.ts';

import process from 'node:process';

import type { HostClient } from '../host-client/index.ts';
import { MCP_USAGE, composeHost, composeSocketClient, parseMcpFlags, readVersion } from './compose.ts';
import type { ComposedSocketClient } from './compose.ts';
import { installShutdownHandlers } from './shutdown.ts';

const flags = parseMcpFlags(process.argv.slice(2));

if (!flags.ok) {
  // Refused before anything is composed or served. Standard output stays empty: it carries only protocol frames.
  process.stderr.write(flags.message);
  process.exitCode = flags.exitCode;
} else if (flags.help) {
  process.stderr.write(MCP_USAGE);
} else {
  const cwd = process.cwd();
  const { allowBuild } = flags;
  // The resident Host runs no command for an agent. `--allow-build` keeps its own Host until each request carries its
  // origin to the resident one. Windows has no host socket yet.
  const inProcess = allowBuild || process.platform === 'win32';
  let composed: ComposedSocketClient | undefined;

  /** Composes on the first call; a failure to compose is retried on the next call and reported to this one. */
  const client: HostClient = {
    async handle(request) {
      composed ??= inProcess
        ? composeHost({ cwd, env: process.env, stderr: process.stderr, origin: 'mcp', allowBuild })
        : composeSocketClient({ cwd, env: process.env, origin: 'mcp' });
      return composed.client.handle(request);
    },
  };

  installShutdownHandlers({
    process,
    dispose: () => composed?.dispose() ?? Promise.resolve(),
    exit: (code) => process.exit(code),
  });

  try {
    process.exitCode = await runMcpShim({
      client,
      version: readVersion(),
      stdin: process.stdin,
      stdout: protocolStdout,
      stderr: process.stderr,
    });
  } catch (error) {
    process.stderr.write(`gsd-atlas-mcp: error internal_error: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  } finally {
    await composed?.dispose();
  }
}
