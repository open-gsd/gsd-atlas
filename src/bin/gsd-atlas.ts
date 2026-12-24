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

import { brokenOffExit, isCommitHookCheck, runCli } from '../cli/index.ts';
import { runCliMain } from './cli-main.ts';
import { PACKAGE_ROOT, composeCliClient, readVersion, residentHostPaths, userDirOf } from './compose.ts';
import { stableNodePath } from './node-path.ts';
import { installShutdownHandlers } from './shutdown.ts';

const argv = process.argv.slice(2);
/** The exit code the command returned, once it has: a crash after that does not undo what was found. */
let decided: number | undefined;

// A crash is no reason to stop a commit (D-14). This stands first, so that it covers all that follows; what fails while
// Node is still loading the modules ends with Node's own exit code 1, which the git hook tells apart.
if (isCommitHookCheck(argv)) {
  let ending = false;
  const brokeOff = (): void => {
    if (ending) return;
    ending = true;
    const { code, warning } = brokenOffExit(argv, decided);
    process.exitCode = code;
    const end = (): void => {
      process.exit(code);
    };
    // Both streams are written out before the process ends. A stream that can not be written to ends it at once.
    try {
      process.stderr.write(warning === null ? '' : `${warning}\n`, () => {
        try {
          process.stdout.write('', end);
        } catch {
          end();
        }
      });
    } catch {
      end();
    }
  };
  process.on('uncaughtException', brokeOff);
  process.on('unhandledRejection', brokeOff);
}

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

const hook = argv[0] === 'hook';
// A hook whose reader has gone still ends with success.
if (hook) process.stdout.on('error', () => {});

const exit = await runCliMain({
  argv,
  stdin: process.stdin,
  compose: () => composeCliClient({ cwd, env: process.env, stderr: process.stderr, fetch: globalThis.fetch }),
  runCli: async (args, io) => (decided = await runCli(args, io)),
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

// A 2 of the command's own run is a failure that reached no judgement, which a commit hook lets through like a crash.
if (exit === 2 && isCommitHookCheck(argv)) {
  const { code, warning } = brokenOffExit(argv, decided);
  if (warning !== null) process.stderr.write(`${warning}\n`);
  process.exitCode = code;
} else process.exitCode = exit;

// A hook has printed all it has to say. A host that never answers, or an input that never closes, must not hold the
// process until the agent gives the hook up and drops its output.
if (hook) process.stdout.write('', () => process.exit(0));
