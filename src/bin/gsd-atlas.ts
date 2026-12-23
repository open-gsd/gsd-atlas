#!/usr/bin/env node
/**
 * The `gsd-atlas` command: it wires the real process into `runCliMain` (`cli-main.ts`): the shared composition root
 * (`compose.ts`, the one place that knows the working directory, the home directory and the environment) builds the
 * client on the first request, and it goes to the CLI adapter together with the real environment `init` and the
 * relative `--repo` and `--cwd` flags need. Whatever opens a store is served by the resident host, which keeps working
 * on a request after this command is gone. A Host the command composed for itself is closed, and the Grammar Engine's
 * workers with it, when the command ends or on the first SIGTERM or SIGINT (`shutdown.ts`).
 */
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

import { runCli } from '../cli/index.ts';
import { runCliMain } from './cli-main.ts';
import { PACKAGE_ROOT, composeCliClient, readVersion, residentHostPaths, userDirOf } from './compose.ts';
import { stableNodePath } from './node-path.ts';
import { installShutdownHandlers } from './shutdown.ts';

const cwd = process.cwd();

/**
 * The MCP server entry registered by `gsd-atlas init`: the `gsd-atlas-mcp` file that sits beside this one, with the
 * extension of this file (`.ts` when run from source, `.js` from the published package), as an absolute path.
 */
const binFile = fileURLToPath(import.meta.url);
const mcpEntry = path.join(path.dirname(binFile), `gsd-atlas-mcp${path.extname(binFile)}`);

/**
 * The Node `init` registers in the agents' settings, for the MCP server and the command hooks: a path that survives a
 * Node upgrade where there is one (D-26). The host and the compiler worker start now, on `process.execPath`.
 */
const registeredNode = stableNodePath({
  execPath: process.execPath,
  version: process.versions.node,
  platform: process.platform,
  env: process.env,
  temporary: [os.tmpdir(), '/tmp', '/run/user', process.env['TMPDIR'], process.env['XDG_RUNTIME_DIR']].filter((folder) => folder !== undefined),
});

/**
 * One question to the person, on the terminal: the question and the preview go to standard error (standard output stays
 * one JSON envelope) and the answer is one line from standard input. End of input answers with an empty line, which is "no".
 */
function askOnTerminal(question: string): Promise<string> {
  return new Promise((resolve) => {
    const lines = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: true });
    lines.once('close', () => {
      resolve('');
    });
    lines.question(question, (answer) => {
      resolve(answer);
      lines.close();
    });
  });
}

const argv = process.argv.slice(2);
const hook = argv[0] === 'hook';
// A hook whose reader has gone still ends with success.
if (hook) process.stdout.on('error', () => {});

process.exitCode = await runCliMain({
  argv,
  stdin: process.stdin,
  compose: () => composeCliClient({ cwd, env: process.env, stderr: process.stderr, fetch: globalThis.fetch }),
  runCli,
  version: readVersion,
  stdout: process.stdout,
  stderr: process.stderr,
  cwd,
  // `allow` needs a person: both standard input (the answer) and standard error (the preview and the question) must be a terminal.
  isTTY: process.stdin.isTTY === true && process.stderr.isTTY === true,
  // `profile confirm` also needs standard output to be one.
  stdoutIsTTY: process.stdout.isTTY === true,
  prompt: askOnTerminal,
  init: {
    home: os.homedir(),
    cwd,
    platform: process.platform,
    env: process.env,
    mcp: { command: registeredNode, args: [mcpEntry] },
    skillsSource: path.join(PACKAGE_ROOT, 'skills'),
    claude: () => ({
      skillsDir: path.join(PACKAGE_ROOT, 'skills'),
      cliEntry: binFile,
      userDir: userDirOf(process.env, os.homedir()),
      hostPaths: residentHostPaths(process.env, os.homedir()),
    }),
  },
  installShutdown: (dispose) => {
    installShutdownHandlers({ process, dispose, exit: (code) => process.exit(code) });
  },
});

// A hook has printed all it has to say. A host that never answers, or an input that never closes, must not hold the
// process until the agent gives the hook up and drops its output.
if (hook) process.stdout.write('', () => process.exit(0));
