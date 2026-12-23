#!/usr/bin/env node
/**
 * The `gsd-atlas-mcp` command: a stateless MCP server on stdio (HST-01). The first import is the MCP shim, whose own
 * first import is the stdout guard, so the guard runs before any other module code (research Pitfall 8). Nothing is
 * composed before the first tool call, so `initialize` and `tools/list` are answered before any host, tenant, store,
 * watcher or grammar exists.
 *
 * Tool calls go to the resident host over its socket (FOUND-04), which is launched detached when none serves and
 * stays for other clients when this server ends. While this server runs it keeps one connection to a serving host, so
 * that idleness does not end the host of an open session (D-21); that connection starts no host. On Windows, where the host has no socket yet, this server composes its
 * own Host in process; that Host is closed, with its workers, when input ends or on the first SIGTERM or SIGINT (exit
 * 143 or 130; a second signal exits at once), so a client that terminates the server by signal leaves no dirty
 * sentinel, no held lease and no uncheckpointed WAL behind (IN-07).
 *
 * The one flag is `--allow-build` (D-15, SEC-02). It goes to the host with each request. This is the MCP origin: the
 * Host never records an approval for it and, unless the person who started the server passed the flag, never runs a
 * command from the user's permission list.
 */
import { protocolStdout, runMcpShim } from '../mcp-shim/index.ts';

import os from 'node:os';
import process from 'node:process';

import { holdResidentHost } from '../host-client/index.ts';
import type { HostClient } from '../host-client/index.ts';
import { MCP_USAGE, composeHost, composeSocketClient, parseMcpFlags, readVersion, residentHostPaths } from './compose.ts';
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
  // Windows has no host socket yet.
  const inProcess = process.platform === 'win32';
  let composed: ComposedSocketClient | undefined;
  let hold: ReturnType<typeof holdResidentHost> | undefined;

  /** Composes on the first call; a failure to compose is retried on the next call and reported to this one. */
  const client: HostClient = {
    async handle(request) {
      composed ??= inProcess
        ? composeHost({ cwd, env: process.env, stderr: process.stderr, origin: 'mcp', allowBuild, fetch: globalThis.fetch })
        : composeSocketClient({ cwd, env: process.env, origin: 'mcp', allowBuild });
      return composed.client.handle(request);
    },
  };

  installShutdownHandlers({
    process,
    dispose: () => {
      hold?.stop();
      return composed?.dispose() ?? Promise.resolve();
    },
    exit: (code) => process.exit(code),
  });

  if (!inProcess) {
    try {
      hold = holdResidentHost({ paths: residentHostPaths(process.env, os.homedir()) });
    } catch {
      // No socket path is short enough for this cache directory: there is no host to hold, and tool calls say why.
    }
  }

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
    hold?.stop();
    await composed?.dispose();
  }
}
