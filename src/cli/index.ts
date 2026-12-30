/**
 * The command-line adapter. It parses argv, sends one Request through the HostClient and prints
 * the Envelope; it imports nothing but the host-client seam (adapter rule). The composition root
 * (src/bin/gsd-atlas.ts) decides which HostClient it talks to.
 *
 * Output contract: stdout carries exactly one JSON envelope per request (nothing else, and the envelope is printed
 * as the Host returned it), stderr carries the human reasons, one line per error or warning diagnostic.
 * Exit codes (src/cli/exit.ts): 0 ok; 1 usage error, invalid arguments, or a target that is neither a module folder
 * nor a known module id; 2 any other failure; 3 the writer lease is held by another process or the host is busy;
 * 4 and 5 are `check`'s, a rule break and nothing checked.
 */
import { createReadStream, readdirSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { INDEX_STATE_SCHEMA, MAX_BODY_BYTES, PROTOCOL_VERSION, codeMapLines, guideLines, worktreeLines } from '../host-client/index.ts';
import type { CodeMapState, Envelope, GuideStatus, GuidedRefusal, HostClient, IndexStateData, Request, WorktreeStateLike } from '../host-client/index.ts';
import { runAllow } from './allow.ts';
import { runBug } from './bug.ts';
import { runCheckCommand } from './check.ts';
import { runDiagnostics } from './diagnostics.ts';
import { runGitHookInstall } from './git-hook.ts';
import { EXIT_FAILURE, EXIT_LEASE_HELD, EXIT_NOTHING_CHECKED, EXIT_OK, EXIT_RULE_BREAK, EXIT_USAGE, brokenOffExit, exitCodeFor, isCommitHookCheck } from './exit.ts';
import { INIT_SCHEMA, runInit } from './init.ts';
import type { IndexState, InitEnvironment } from './init.ts';
import { AGENT_IDS } from './init-targets.ts';
import type { AgentId } from './init-targets.ts';
import { parseProfileEdits, runProfile, runProfileConfirm } from './profile.ts';
import { runRules, runRulesAllow, runRulesApprove, runRulesLower, runRulesRefresh } from './rules.ts';
import { jsonLine, oneLine, printEnvelope, ratedLine } from './text.ts';
import { COMMANDS, FLAGS, inputFromFlags, requestFor, resolveCommand, tellInput, unusedFlag } from './tool-commands.ts';
import type { Command, FlagValues } from './tool-commands.ts';

export { INIT_SCHEMA };

export { EXIT_FAILURE, EXIT_LEASE_HELD, EXIT_NOTHING_CHECKED, EXIT_OK, EXIT_RULE_BREAK, EXIT_USAGE, brokenOffExit, exitCodeFor, isCommitHookCheck };

export interface CliIo {
  readonly client: HostClient;
  /** Read lazily, so `--help` and usage errors never touch package.json. */
  readonly version: () => string;
  readonly stdout: { write(text: string): unknown };
  readonly stderr: { write(text: string): unknown };
  /** Home, working directory, platform, environment and MCP launch command for `init`, and the paths `git-hook install` sends; the bin supplies it. */
  readonly init?: InitEnvironment;
  /** The working directory relative `--repo` and `--cwd` values are resolved against. Default: this process's. */
  readonly cwd?: string;
  /** True when standard input and the stream the person reads are a terminal. Only `allow`, `diagnostics`, `bug`, `profile confirm` and the changing `rules` commands use one; absent means none. */
  readonly isTTY?: boolean;
  /** True when standard output is a terminal. Only `profile confirm` and `rules allow`, `lower` and `approve` also need that; absent means it is not. */
  readonly stdoutIsTTY?: boolean;
  /** Asks one question on the terminal and resolves to the line typed. Only `allow`, `diagnostics`, `bug`, `profile confirm` and `rules allow`, `lower` and `approve` ask. */
  readonly prompt?: (question: string) => Promise<string>;
  /** What `tell --event -` reads. Default: this process's standard input. */
  readonly stdin?: AsyncIterable<string | Uint8Array>;
}

const USAGE = [
  'Usage: gsd-atlas [--version | -v] [--help | -h]',
  ...COMMANDS.map((command) => `       ${command.usage}`),
  'Selection flags (every repository command): --repo <dir>  --cwd <dir>',
  'Paging flags (find, refs, context, impact): --budget <tokens>  --more <cursor>  --fresh <path> (repeatable)  --limit <n>',
  'History flags (history): --at <revision> (required)  --path <file> (one file of that commit)  --limit <n>  --budget <tokens>. History reads git objects only: it never writes to the index and never contacts a remote.',
  'Root flags (where modules are searched; each one replaces its default):',
  '       --repo-root <dir>  --user-dir <dir>  --builtin-dir <dir>  --npm-root <dir> (repeatable)',
  'Output: one JSON envelope on stdout (profile, rules, rules refresh and check print a report unless --json is given; git-hook install prints text); reasons on stderr. Exit codes: 0 ok, 1 usage error, 2 failure, 3 writer lease held or host busy, 4 rule break (check), 5 no rule that applies could be checked (check).',
  '',
].join('\n');

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A usage error: the reason (one line, it can quote what the user typed), then the usage text. */
function usageError(io: CliIo, message: string): number {
  io.stderr.write(`gsd-atlas: ${oneLine(message)}\n${USAGE}`);
  return EXIT_USAGE;
}

interface RootFlags {
  readonly 'repo-root'?: string | undefined;
  readonly 'user-dir'?: string | undefined;
  readonly 'builtin-dir'?: string | undefined;
  readonly 'npm-root'?: string[] | undefined;
}

/**
 * The root flags the user gave, as absolute paths: a relative flag means relative to this process's
 * working directory, so it is resolved here, before the host sees it. Undefined when no flag was given.
 */
function rootsFrom(flags: RootFlags): Record<string, unknown> | undefined {
  const roots: Record<string, unknown> = {};
  if (flags['repo-root'] !== undefined) {
    roots['repoRoot'] = path.resolve(flags['repo-root']);
  }
  if (flags['user-dir'] !== undefined) {
    roots['userDir'] = path.resolve(flags['user-dir']);
  }
  if (flags['builtin-dir'] !== undefined) {
    roots['builtinDir'] = path.resolve(flags['builtin-dir']);
  }
  if (flags['npm-root'] !== undefined) {
    roots['npmRoots'] = flags['npm-root'].map((root) => path.resolve(root));
  }
  return Object.keys(roots).length === 0 ? undefined : roots;
}

/** `status` as text: the resident host's part of the reply, then the Code Map, one line each. A reply without both adds nothing. */
function statusText(data: unknown): string | null {
  const { guide, code_map: codeMap } = (data ?? {}) as { readonly guide?: GuideStatus; readonly code_map?: CodeMapState };
  const lines = [...(guide === undefined ? [] : guideLines(guide)), ...(codeMap === undefined ? [] : codeMapLines(codeMap))];
  return lines.length === 0 ? null : lines.map((line) => `gsd-atlas: ${oneLine(line)}\n`).join('');
}

/** `health` as text: what each worktree costs now, one line each. */
function worktreeText(data: unknown): string | null {
  const states = (data as { readonly states?: readonly WorktreeStateLike[] } | null)?.states;
  return states === undefined
    ? null
    : worktreeLines(states)
        .map((line) => `gsd-atlas: ${oneLine(line)}\n`)
        .join('');
}

/**
 * Send one request, print the envelope exactly as returned, then one reason line per error or warning. `confirm` makes
 * the lines a reply that succeeded adds on stderr (a rating says what it recorded, `status` its resident host). `status`
 * with no index adds its lines too: its refusal carries the resident host's part.
 */
async function send(io: CliIo, request: Request, confirm?: (data: unknown) => string | null): Promise<number> {
  let envelope: Envelope;
  try {
    envelope = await io.client.handle(request);
  } catch (error) {
    io.stderr.write(`gsd-atlas: error internal_error: ${oneLine(reasonOf(error))}\n`);
    return EXIT_FAILURE;
  }
  printEnvelope(io, envelope);
  // A hint rides on the envelope (the fixed `gsd-atlas bug` sentence of `status` and `health`); the person at the terminal is told too.
  for (const hint of envelope.hints ?? []) io.stderr.write(`gsd-atlas: hint: ${oneLine(hint)}\n`);
  const code = exitCodeFor(envelope);
  const { guide } = envelope as GuidedRefusal;
  if (confirm !== undefined && (code === EXIT_OK || guide !== undefined)) {
    const line = confirm(guide === undefined ? envelope.data : { guide });
    if (line !== null) io.stderr.write(line);
  }
  return code;
}

const langRequest = (kind: string, args: Record<string, unknown>): Request => ({ protocol: PROTOCOL_VERSION, kind, args });

/**
 * Ask the Host whether the repository around `cwd` has an index (the internal `index_state` request, not an MCP tool).
 * Anything but a well-formed ok reply is `unknown`, and init then falls back to its file-system probe.
 */
async function askIndexState(client: HostClient, cwd: string): Promise<IndexState> {
  const reply = await client.handle({ protocol: PROTOCOL_VERSION, kind: 'index_state', args: { cwd } });
  const data = reply.data as Partial<IndexStateData> | null;
  if (!reply.ok || reply.schema !== INDEX_STATE_SCHEMA || typeof data !== 'object' || data === null || typeof data.indexed !== 'boolean') {
    return { kind: 'unknown' };
  }
  if (data.indexed) {
    return { kind: 'indexed' };
  }
  return typeof data.repo === 'string' && data.repo !== '' ? { kind: 'not_indexed', repo: data.repo } : { kind: 'unknown' };
}

/**
 * `gsd-atlas init`: validate the flags, run it and print its envelope. It edits files and launches no program; the one
 * thing it asks the host is whether the working directory's repository has an index, for the `gsd-atlas build` hint.
 */
async function init(io: CliIo, values: FlagValues): Promise<number> {
  const wanted = new Set<AgentId>();
  for (const name of Array.isArray(values.agent) ? values.agent : []) {
    const agent = AGENT_IDS.find((id) => id === name);
    if (agent === undefined) {
      return usageError(io, `unknown agent "${name}" (expected ${AGENT_IDS.join(', ')})`);
    }
    wanted.add(agent);
  }
  const remove = values.remove === true;
  const rotateHookToken = values['rotate-hook-token'] === true;
  const given = values['hook-port'];
  let hookPort: number | undefined;
  if (typeof given === 'string') {
    hookPort = /^\d+$/.test(given) ? Number(given) : Number.NaN;
    // The range the user configuration accepts.
    if (!(hookPort >= 1024 && hookPort <= 65535)) {
      return usageError(io, '--hook-port needs a port from 1024 to 65535');
    }
  }
  if (remove && (hookPort !== undefined || rotateHookToken)) {
    return usageError(io, '--remove takes neither --hook-port nor --rotate-hook-token');
  }
  // Both belong to Claude Code's hooks, so a selection without it would drop them without a word.
  if ((hookPort !== undefined || rotateHookToken) && wanted.size > 0 && !wanted.has('claude')) {
    return usageError(io, '--hook-port and --rotate-hook-token apply only to --agent claude');
  }
  if (io.init === undefined) {
    io.stderr.write('gsd-atlas: error init_unavailable: init is not available in this build\n');
    return EXIT_FAILURE;
  }
  const environment: InitEnvironment = { ...io.init, indexState: io.init.indexState ?? ((cwd) => askIndexState(io.client, cwd)) };
  const result = await runInit(
    {
      dryRun: values['dry-run'] === true,
      agents: wanted.size === 0 ? 'all' : [...wanted],
      remove,
      rotateHookToken,
      ...(hookPort === undefined ? {} : { hookPort }),
    },
    environment,
  );
  io.stdout.write(jsonLine(result.envelope));
  for (const line of result.stderrLines) {
    io.stderr.write(`${line}\n`);
  }
  return result.exitCode;
}

/**
 * The text of `tell`'s event: standard input for `-`, else the file, a relative one read from the working directory. No
 * more is read than the host accepts in one request.
 */
async function readEvent(io: CliIo, source: string): Promise<{ readonly text: string } | { readonly refused: string }> {
  const stream: AsyncIterable<string | Uint8Array> =
    source === '-' ? (io.stdin ?? process.stdin) : createReadStream(path.resolve(io.cwd ?? '.', source));
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of stream) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > MAX_BODY_BYTES) return { refused: `the event is larger than ${String(MAX_BODY_BYTES)} bytes` };
      chunks.push(bytes);
    }
  } catch (error) {
    return { refused: `the event could not be read: ${reasonOf(error)}` };
  }
  return { text: Buffer.concat(chunks).toString('utf8') };
}

/** `gsd-atlas tell --event <file | ->`: read one event, check it and send it. No reason repeats the text it read. */
async function tell(io: CliIo, command: Command, values: FlagValues): Promise<number> {
  const source = values.event;
  if (typeof source !== 'string' || source === '') return usageError(io, 'tell needs --event <file>, or --event - for standard input');
  const read = await readEvent(io, source);
  if ('refused' in read) return usageError(io, read.refused);
  let event: unknown;
  try {
    event = JSON.parse(read.text);
  } catch {
    return usageError(io, 'the event is not JSON');
  }
  const input = tellInput(event);
  return input.ok ? send(io, requestFor(command, input.input)) : usageError(io, input.message);
}

/** The `rules` commands: each takes exactly the arguments named here. */
const RULES_ARGUMENTS: Readonly<Record<string, readonly string[]>> = {
  rules: [],
  'rules allow': ['<rule>', '<api>'],
  'rules lower': ['<rule>'],
  'rules approve': ['<path>'],
  'rules refresh': [],
};

async function rules(io: CliIo, command: Command, rest: readonly string[], values: FlagValues): Promise<number> {
  const wanted = RULES_ARGUMENTS[command.name] ?? [];
  if (rest.length !== wanted.length) {
    return usageError(io, wanted.length === 0 ? `${command.name} takes no arguments, only flags` : `${command.name} takes ${wanted.join(' ')}`);
  }
  const base = io.cwd ?? path.resolve('.');
  const selection = {
    repo: typeof values.repo === 'string' ? path.resolve(base, values.repo) : undefined,
    cwd: typeof values.cwd === 'string' ? path.resolve(base, values.cwd) : undefined,
  };
  const text = (value: string | boolean | string[] | undefined): string | undefined => (typeof value === 'string' ? value : undefined);
  const [first = '', second = ''] = rest;
  switch (command.name) {
    case 'rules allow':
      return runRulesAllow(io, { ...selection, rule: first, api: second, reason: text(values.reason), in: text(values.in), until: text(values.until) });
    case 'rules lower':
      return runRulesLower(io, { ...selection, rule: first, reason: text(values.reason) });
    case 'rules approve':
      return runRulesApprove(io, { ...selection, path: first });
    case 'rules refresh':
      return runRulesRefresh(io, { ...selection, json: values.json === true });
    default:
      return runRules(io, { ...selection, json: values.json === true });
  }
}

function isReadableFolder(folder: string): boolean {
  try {
    readdirSync(folder);
    return true;
  } catch {
    return false;
  }
}

/** `gsd-atlas check`: the flags that exclude each other are refused here, before anything is sent. */
async function check(io: CliIo, rest: readonly string[], values: FlagValues): Promise<number> {
  if (rest.length > 0) return usageError(io, 'check takes no arguments, only flags');
  const { staged, base: from, 'rules-dir': rulesDir } = values;
  const commitHook = values['commit-hook'] === true;
  if (staged === true && from !== undefined) return usageError(io, 'check takes either --staged or --base, not both');
  if (commitHook && staged !== true) return usageError(io, '--commit-hook judges a commit, so it needs --staged');
  if (from === '') return usageError(io, '--base needs a commit');
  if (rulesDir === '') return usageError(io, '--rules-dir needs a folder');
  const workdir = io.cwd ?? path.resolve('.');
  // Sent on, a folder that is not there would only leave its rules unchecked, and the check could still pass.
  if (typeof rulesDir === 'string' && !isReadableFolder(path.resolve(workdir, rulesDir))) {
    return usageError(io, '--rules-dir is not a folder that can be read');
  }
  return runCheckCommand(io, {
    repo: typeof values.repo === 'string' ? path.resolve(workdir, values.repo) : undefined,
    cwd: typeof values.cwd === 'string' ? path.resolve(workdir, values.cwd) : undefined,
    staged: staged === true,
    base: typeof from === 'string' ? from : undefined,
    rulesDir: typeof rulesDir === 'string' ? rulesDir : undefined,
    commitHook,
    older: values.older === true,
    json: values.json === true,
    workdir,
    env: io.init?.env ?? {},
  });
}

export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        version: { type: 'boolean', short: 'v' },
        help: { type: 'boolean', short: 'h' },
        ...FLAGS,
      },
    });
  } catch (error) {
    return usageError(io, reasonOf(error));
  }

  const { positionals } = parsed;
  const values = parsed.values as FlagValues;
  if (parsed.values.version === true) {
    io.stdout.write(`gsd-atlas ${io.version()}\n`);
    return EXIT_OK;
  }
  if (parsed.values.help === true) {
    io.stdout.write(USAGE);
    return EXIT_OK;
  }

  if (positionals[0] === undefined) {
    return usageError(io, 'a command is required');
  }
  const found = resolveCommand(positionals);
  if (found === undefined) {
    return usageError(io, 'unknown command');
  }
  const { command, rest } = found;
  const stray = unusedFlag(command, values);
  if (stray !== undefined) {
    return usageError(io, `--${stray} does not apply to ${command.name}`);
  }

  switch (command.kind) {
    case 'init':
      if (rest.length > 0) {
        return usageError(io, 'init takes no arguments, only --agent, --dry-run, --remove, --hook-port and --rotate-hook-token');
      }
      return init(io, values);
    case 'allow': {
      // Everything after the first `--` is the command to approve, flags and all, so it is cut from argv here: parseArgs
      // reports those tokens as positionals but not where the `--` was.
      const dash = argv.indexOf('--');
      const toApprove = dash === -1 ? [] : argv.slice(dash + 1);
      if (positionals.length - toApprove.length > 1) {
        return usageError(io, 'allow takes its command after a double dash: gsd-atlas allow -- <executable> <args...>');
      }
      const moduleName = typeof values.module === 'string' ? values.module : undefined;
      if (moduleName === '') {
        return usageError(io, '--module needs the name of a language module');
      }
      if (moduleName !== undefined && toApprove.length > 0) {
        return usageError(io, 'allow takes either --module <name> or a command after a double dash, not both');
      }
      if (moduleName === undefined && toApprove.length === 0) {
        return usageError(io, 'allow needs the command to approve after a double dash: gsd-atlas allow -- <executable> <args...>');
      }
      const base = io.cwd ?? path.resolve('.');
      return runAllow(io, {
        repo: typeof values.repo === 'string' ? path.resolve(base, values.repo) : undefined,
        cwd: typeof values.cwd === 'string' ? path.resolve(base, values.cwd) : undefined,
        workdir: typeof values.workdir === 'string' ? values.workdir : undefined,
        module: moduleName,
        argv: moduleName === undefined ? toApprove : undefined,
      });
    }
    case 'profile': {
      if (rest.length > 0) {
        return usageError(io, `${command.name} takes no arguments, only flags`);
      }
      const base = io.cwd ?? path.resolve('.');
      const selection = {
        repo: typeof values.repo === 'string' ? path.resolve(base, values.repo) : undefined,
        cwd: typeof values.cwd === 'string' ? path.resolve(base, values.cwd) : undefined,
      };
      if (command.name === 'profile') {
        return runProfile(io, { ...selection, json: values.json === true });
      }
      const parsed = parseProfileEdits(Array.isArray(values.set) ? values.set : []);
      return parsed.ok ? runProfileConfirm(io, { ...selection, edits: parsed.edits }) : usageError(io, parsed.message);
    }
    case 'rules':
      return rules(io, command, rest, values);
    case 'check':
      return check(io, rest, values);
    case 'git-hook': {
      if (rest.length > 0) {
        return usageError(io, `${command.name} takes no arguments, only flags`);
      }
      const base = io.cwd ?? path.resolve('.');
      return runGitHookInstall(io, {
        repo: typeof values.repo === 'string' ? path.resolve(base, values.repo) : undefined,
        cwd: typeof values.cwd === 'string' ? path.resolve(base, values.cwd) : undefined,
      });
    }
    case 'bug': {
      if (rest.length > 0) {
        return usageError(io, 'bug takes no arguments, only flags');
      }
      const base = io.cwd ?? path.resolve('.');
      const text = (value: string | boolean | string[] | undefined): string | undefined => (typeof value === 'string' ? value : undefined);
      return runBug(
        io,
        {
          repo: typeof values.repo === 'string' ? path.resolve(base, values.repo) : undefined,
          cwd: typeof values.cwd === 'string' ? path.resolve(base, values.cwd) : undefined,
          what: text(values.what),
          expected: text(values.expected),
          steps: text(values.steps),
          feature: text(values.feature),
          rating: text(values.rating),
          answer: text(values.answer),
          include: text(values.include),
          mode: text(values.mode),
          confirmRaw: values['confirm-raw'] === true,
          clear: values.clear === true,
        },
        (message) => usageError(io, message),
      );
    }
    case 'diagnostics': {
      const [sub, ...others] = rest;
      const base = io.cwd ?? path.resolve('.');
      return runDiagnostics(
        io,
        {
          sub,
          rest: others,
          repo: typeof values.repo === 'string' ? path.resolve(base, values.repo) : undefined,
          cwd: typeof values.cwd === 'string' ? path.resolve(base, values.cwd) : undefined,
          note: typeof values.note === 'string' ? values.note : undefined,
          rating: typeof values.rating === 'string' ? values.rating : undefined,
          feature: typeof values.feature === 'string' ? values.feature : undefined,
          save: values.save === true,
        },
        (message) => usageError(io, message),
      );
    }
    case 'guide': {
      if (command.name === 'tell') {
        return rest.length > 0 ? usageError(io, 'tell takes no arguments, only --event') : tell(io, command, values);
      }
      const input = inputFromFlags(command, values, rest, { cwd: io.cwd ?? path.resolve('.') });
      return input.ok ? send(io, requestFor(command, input.input)) : usageError(io, input.message);
    }
    case 'lang': {
      const roots = rootsFrom(values as RootFlags);
      if (command.name === 'lang list') {
        if (rest.length > 0) {
          return usageError(io, 'lang list takes no arguments, only root flags');
        }
        return send(io, langRequest('lang_list', roots === undefined ? {} : { roots }));
      }
      const [target, ...extra] = rest;
      if (target === undefined) {
        return usageError(io, 'lang test needs a module folder or module id');
      }
      if (extra.length > 0) {
        return usageError(io, 'lang test takes exactly one module folder or module id');
      }
      return send(io, langRequest('lang_test', roots === undefined ? { target } : { target, roots }));
    }
    default: {
      const input = inputFromFlags(command, values, rest, { cwd: io.cwd ?? path.resolve('.') });
      if (!input.ok) {
        return usageError(io, input.message);
      }
      const status = command.request === 'status' && values.json !== true ? statusText : undefined;
      const text = command.name === 'health' ? worktreeText : status;
      return send(io, requestFor(command, input.input), command.request === 'rate' ? ratedLine : text);
    }
  }
}
