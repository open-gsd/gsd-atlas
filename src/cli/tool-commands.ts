/**
 * The command table of the CLI adapter (QRY-04): which command sends which request, which flags it accepts and how
 * flags and positionals become the input of that request.
 *
 * A tool command (find, refs, context, impact, health) validates its input against the same zod schema the MCP
 * server publishes and builds its Request with the same function (`buildRequest`), so the Host receives an
 * identical request from either adapter; parity is structural, not a convention. An index command (build,
 * maintain, status) has no MCP tool; its request is the Host's own kind.
 *
 * This module imports only the host-client seam (adapter rule) and node:path.
 */
import path from 'node:path';

import { ANSWER_ID_PATTERN, GUIDE_TOOLS, PROTOCOL_VERSION, RATING_FEATURES, RATING_VALUES, TOOLS, buildGuideRequest, buildRequest, tellEventSchema } from '../host-client/index.ts';
import type { GuideToolName, Request, ToolName } from '../host-client/index.ts';

/**
 * Every flag the CLI knows, once. A command lists the names it uses, so "does this command accept this flag" is a
 * lookup in data, not a branch. `--version` and `--help` are handled before any command and are not here.
 */
export const FLAGS = {
  repo: { type: 'string' },
  cwd: { type: 'string' },
  budget: { type: 'string' },
  more: { type: 'string' },
  fresh: { type: 'string', multiple: true },
  limit: { type: 'string' },
  kind: { type: 'string' },
  mode: { type: 'string' },
  // Repeatable for `ask`; every other command takes the last one given.
  path: { type: 'string', multiple: true },
  question: { type: 'string' },
  symbol: { type: 'string', multiple: true },
  cursor: { type: 'string' },
  event: { type: 'string' },
  at: { type: 'string' },
  depth: { type: 'string' },
  full: { type: 'boolean' },
  since: { type: 'string' },
  rule: { type: 'string' },
  agent: { type: 'string', multiple: true },
  'dry-run': { type: 'boolean' },
  remove: { type: 'boolean' },
  'hook-port': { type: 'string' },
  'rotate-hook-token': { type: 'boolean' },
  workdir: { type: 'string' },
  module: { type: 'string' },
  'repo-root': { type: 'string' },
  'user-dir': { type: 'string' },
  'builtin-dir': { type: 'string' },
  'npm-root': { type: 'string', multiple: true },
  session: { type: 'boolean' },
  feature: { type: 'string' },
  last: { type: 'boolean' },
  note: { type: 'string' },
  rating: { type: 'string' },
  save: { type: 'boolean' },
  what: { type: 'string' },
  expected: { type: 'string' },
  steps: { type: 'string' },
  answer: { type: 'string' },
  include: { type: 'string' },
  'confirm-raw': { type: 'boolean' },
  clear: { type: 'boolean' },
  json: { type: 'boolean' },
  set: { type: 'string', multiple: true },
  reason: { type: 'string' },
  in: { type: 'string' },
  until: { type: 'string' },
  staged: { type: 'boolean' },
  base: { type: 'string' },
  'rules-dir': { type: 'string' },
  'commit-hook': { type: 'boolean' },
  older: { type: 'boolean' },
} as const;

export type FlagName = keyof typeof FLAGS;

/** What the argument parser found: only the flags the user gave are present. */
export type FlagValues = Readonly<Partial<Record<FlagName, string | boolean | string[] | undefined>>>;

/** The module-root flags of the `lang` commands. */
export const ROOT_FLAGS: readonly FlagName[] = ['repo-root', 'user-dir', 'builtin-dir', 'npm-root'];

/** The flags of the code tools that choose the repository and shape the answer. */
const SELECTION: readonly FlagName[] = ['repo', 'cwd'];
const PAGING: readonly FlagName[] = ['budget', 'more', 'fresh', 'limit'];

/**
 * The tasks `maintain` runs, as the Host accepts them (`all` runs every other one, in this order). Kept here because an
 * adapter imports nothing but the host-client seam; scripts/cli-e2e.test.ts checks this list against the Host's.
 */
export const MAINTAIN_TASKS = ['reconcile', 'resolve', 'refresh', 'collect', 'compact', 'check', 'all'] as const;

/** The only tasks `--full` (a full vacuum) applies to. */
const FULL_TASKS: ReadonlySet<string> = new Set(['compact', 'all']);

/** The window of `status`: a count of 1 to 9999 and a unit of minutes, hours or days, as the Host reads it. */
const SINCE = /^[1-9][0-9]{0,3}[mhd]$/;

/** The window `status` shows when `--since` is not given. */
const DEFAULT_SINCE = '7d';

/**
 * How a command takes its positional arguments. `tool name` is `history`'s pair: the code tool, then the symbol. `value` is
 * `rate`'s up, meh or down. `handle` is `explain`'s one argument: a fact handle, or an answer id (told apart by its shape).
 * `intent` is what `ask` asks about.
 */
export type Positional = 'name' | 'task' | 'tool name' | 'value' | 'handle' | 'intent' | 'none';

/**
 * The data types and modes of `bug` (SKL-04), as the Host reads them. Kept here because an adapter imports nothing but the
 * host-client seam; scripts/bug-e2e.test.ts checks these lists against the diagnostics module's.
 */
export const BUG_INCLUDE = ['problem', 'versions', 'health', 'recorder', 'failing'] as const;
export const BUG_MODES = ['hashed', 'redacted', 'raw'] as const;

/** The code tools `history` can answer as of a commit (the Host's `HISTORY_TOOLS`, kept here because an adapter imports only the host-client seam). */
export const HISTORY_TOOLS = ['find', 'refs', 'context', 'impact'] as const;

/** The intents `ask` takes: one for each question tool of the Guide. */
const ASK_INTENTS: readonly string[] = GUIDE_TOOLS.flatMap((tool) => (tool.intent === 'tell' ? [] : [tool.intent]));

export interface Command {
  /** What the user types; `lang list`, `lang test`, `profile confirm`, `git-hook install` and four `rules` commands have two words. */
  readonly name: string;
  /** `tool`: an MCP tool's twin. `guide`: a Guide tool's twin. `index`: a Host request with no MCP tool. `history`: a code tool as of a commit. `lang`, `init`, `allow`, `diagnostics`, `bug`, `profile`, `rules`, `check` and `git-hook` have their own handlers. */
  readonly kind: 'tool' | 'guide' | 'index' | 'history' | 'lang' | 'init' | 'allow' | 'diagnostics' | 'bug' | 'profile' | 'rules' | 'check' | 'git-hook';
  /** The MCP tool whose schema and request builder this command shares. */
  readonly tool?: ToolName;
  /** The Host request kind an `index` command sends. */
  readonly request?: string;
  readonly positional: Positional;
  readonly flags: readonly FlagName[];
  /** The line this command has in the usage text. */
  readonly usage: string;
}

export const COMMANDS: readonly Command[] = [
  {
    name: 'find',
    kind: 'tool',
    tool: 'code_find',
    positional: 'name',
    flags: [...SELECTION, ...PAGING, 'kind', 'mode'],
    usage: 'gsd-atlas find <name> [--kind <kind>] [--mode exact|prefix|fuzzy|auto] [selection and paging flags]',
  },
  {
    name: 'refs',
    kind: 'tool',
    tool: 'code_refs',
    positional: 'name',
    flags: [...SELECTION, ...PAGING, 'kind', 'path'],
    usage: 'gsd-atlas refs <name> [--kind <kind>] [--path <file>] [selection and paging flags]',
  },
  {
    name: 'context',
    kind: 'tool',
    tool: 'code_context',
    positional: 'name',
    flags: [...SELECTION, ...PAGING, 'path'],
    usage: 'gsd-atlas context <name> [--path <file>] [selection and paging flags]',
  },
  {
    name: 'impact',
    kind: 'tool',
    tool: 'code_impact',
    positional: 'name',
    flags: [...SELECTION, ...PAGING, 'path', 'depth'],
    usage: 'gsd-atlas impact <name> [--path <file>] [--depth <hops>] [selection and paging flags]',
  },
  {
    name: 'explain',
    kind: 'tool',
    tool: 'code_explain',
    positional: 'handle',
    flags: [...SELECTION],
    usage:
      'gsd-atlas explain <handle | answer id> [--repo <dir>] [--cwd <dir>]   (why atlas said something: the handle is the debug value of a citation, the answer id is the answer_id of an answer; the extractor, tier, grammar version, resolution context, overlay and compiler behind it; reads only, runs no resolver)',
  },
  {
    name: 'history',
    kind: 'history',
    request: 'history',
    positional: 'tool name',
    flags: [...SELECTION, 'budget', 'limit', 'at', 'path', 'kind', 'mode', 'depth'],
    usage:
      'gsd-atlas history <find|refs|context|impact> <name> --at <revision> [--path <file>] [--kind <kind>] [--mode exact|prefix|fuzzy|auto] [--depth <hops>] [--limit <n>] [--budget <tokens>] [--repo <dir>] [--cwd <dir>]   (the code as of a commit, from git alone; never writes to the index; to ask when code changed, use ask history)',
  },
  {
    name: 'health',
    kind: 'tool',
    tool: 'atlas_status',
    positional: 'none',
    flags: [...SELECTION],
    usage: 'gsd-atlas health [--repo <dir>] [--cwd <dir>]   (index status, the atlas_status tool)',
  },
  {
    name: 'ask',
    kind: 'guide',
    positional: 'intent',
    flags: [...SELECTION, 'question', 'symbol', 'path', 'budget', 'cursor', 'since', 'rule'],
    usage: `gsd-atlas ask <${ASK_INTENTS.join('|')}> [--question <text>] [--symbol <name>]... [--path <file>]... [--budget <tokens>] [--cursor <cursor>] [--since <commit|session:id>] [--rule <id>] [--repo <dir>] [--cwd <dir>]   (ask the Guide: the atlas_<intent> tool; ask history tells when a file or a symbol changed, with --since what changed, and with --rule when a rule changed)`,
  },
  {
    name: 'tell',
    kind: 'guide',
    positional: 'none',
    flags: ['event'],
    usage: 'gsd-atlas tell --event <file | ->   (tell the Guide an event, as JSON from a file or standard input, and print its verdict: the atlas_tell tool)',
  },
  {
    name: 'build',
    kind: 'index',
    request: 'build',
    positional: 'none',
    flags: [...SELECTION],
    usage: 'gsd-atlas build [--repo <dir>] [--cwd <dir>]   (index the repository; the only way an index is created)',
  },
  {
    name: 'maintain',
    kind: 'index',
    request: 'maintain',
    positional: 'task',
    flags: [...SELECTION, 'full'],
    usage: `gsd-atlas maintain [${MAINTAIN_TASKS.join('|')}] [--full] [--repo <dir>] [--cwd <dir>]   (exit 3 when another process holds the writer lease)`,
  },
  {
    name: 'status',
    kind: 'index',
    request: 'status',
    positional: 'none',
    flags: [...SELECTION, 'since', 'json'],
    usage: 'gsd-atlas status [--since <count>m|h|d] [--repo <dir>] [--cwd <dir>] [--json]   (local metrics panels; token figures are estimates)',
  },
  {
    name: 'rate',
    kind: 'index',
    request: 'rate',
    positional: 'value',
    flags: [...SELECTION, 'session', 'feature', 'last'],
    usage:
      'gsd-atlas rate up|meh|down [--session | --feature <name> | --last] [--repo <dir>] [--cwd <dir>]   (rate the newest answer, the default, the session or a feature; kept on this machine as an id and the value, no text; only a person rates, there is no tool for it)',
  },
  {
    name: 'init',
    kind: 'init',
    positional: 'none',
    flags: ['agent', 'dry-run', 'remove', 'hook-port', 'rotate-hook-token'],
    usage: 'gsd-atlas init [--agent claude|cursor|codex|xcode-claude] [--dry-run] [--remove] [--hook-port <n>] [--rotate-hook-token]   (without --agent: claude, cursor and codex; xcode-claude only when named)',
  },
  {
    name: 'allow',
    kind: 'allow',
    request: 'allow',
    positional: 'none',
    flags: [...SELECTION, 'workdir', 'module'],
    usage:
      'gsd-atlas allow [--repo <dir>] [--cwd <dir>] [--workdir <dir>] [--module <name>] -- <executable> <args...>   (approve ONE exact command for this repository, run from <dir> relative to it; --module proposes the command its manifest declares instead of the words after --; needs a terminal, shows the command and asks before it writes)',
  },
  {
    name: 'diagnostics',
    kind: 'diagnostics',
    request: 'diagnostics',
    positional: 'none',
    flags: [...SELECTION, 'note', 'rating', 'feature', 'save'],
    usage:
      'gsd-atlas diagnostics enable|types|preview|disable|history   (user-controlled diagnostics, off by default: enable walks through each data type and asks; types [<type>...] changes approvals; preview [--note <text>] [--rating up|meh|down] [--feature <name>] [--save] shows the exact report from approved types, and --save keeps it on this machine; disable turns everything off and removes local reports; history lists saved reports. Nothing is ever sent by this version)',
  },
  {
    name: 'bug',
    kind: 'bug',
    request: 'bug',
    positional: 'none',
    flags: [...SELECTION, 'what', 'expected', 'steps', 'feature', 'rating', 'answer', 'include', 'mode', 'confirm-raw', 'clear'],
    usage:
      'gsd-atlas bug [--what <text>] [--expected <text>] [--steps <text>] [--feature <name>] [--rating up|meh|down] [--answer <id>] [--include problem,versions,health,recorder,failing] [--mode hashed|redacted|raw] [--confirm-raw] [--clear] [--repo <dir>] [--cwd <dir>]   (make a LOCAL bundle for a bug report: at a terminal it asks about each data type, which all start denied; names and paths are hashed unless --mode says otherwise; it shows exactly what it writes and never uploads; --clear empties the flight recorder)',
  },
  {
    name: 'profile',
    kind: 'profile',
    request: 'profile_preview',
    positional: 'none',
    flags: [...SELECTION, 'json'],
    usage:
      'gsd-atlas profile [--json] [--repo <dir>] [--cwd <dir>]   (the environment profile Atlas proposes for this repository, with the evidence for each field, the conflicts and the status; writes nothing)',
  },
  {
    name: 'profile confirm',
    kind: 'profile',
    request: 'profile_confirm',
    positional: 'none',
    flags: [...SELECTION, 'set'],
    usage:
      'gsd-atlas profile confirm [--set <field>=<value> ...] [--repo <dir>] [--cwd <dir>]   (for a person at a terminal, an agent cannot confirm a profile: shows what would be written, asks for your id, then writes okf/atlas/environment-profile.md, which is reviewed in a pull request; fields: node_floor, ts_target, ts_lib, rule_packs)',
  },
  {
    name: 'rules',
    kind: 'rules',
    request: 'rules_list',
    positional: 'none',
    flags: [...SELECTION, 'json'],
    usage:
      'gsd-atlas rules [--json] [--repo <dir>] [--cwd <dir>]   (the rules that apply here, with the approved way, status and approval of each; the exceptions, lowered rules and waiting drafts; every file and source that could not be read; writes nothing)',
  },
  {
    name: 'rules allow',
    kind: 'rules',
    request: 'rules_apply',
    positional: 'none',
    flags: [...SELECTION, 'reason', 'in', 'until'],
    usage:
      'gsd-atlas rules allow <rule> <api> [--reason <text>] [--in <folder or file>] [--until <YYYY-MM-DD>] [--repo <dir>] [--cwd <dir>]   (for a person at a terminal: shows the exception that allows one API, asks for your id, then writes it under okf/atlas/exceptions/; asks for the reason when --reason is absent)',
  },
  {
    name: 'rules lower',
    kind: 'rules',
    request: 'rules_apply',
    positional: 'none',
    flags: [...SELECTION, 'reason'],
    usage:
      'gsd-atlas rules lower <rule> [--reason <text>] [--repo <dir>] [--cwd <dir>]   (for a person at a terminal: makes one built-in rule advise instead of block in this repository)',
  },
  {
    name: 'rules approve',
    kind: 'rules',
    request: 'rules_apply',
    positional: 'none',
    flags: [...SELECTION],
    usage:
      "gsd-atlas rules approve <path> [--repo <dir>] [--cwd <dir>]   (for a person at a terminal: approves a draft under okf/atlas/drafts/, or a rule file that waits for a new approval; the path is written from the repository's root)",
  },
  {
    name: 'rules refresh',
    kind: 'rules',
    request: 'rules_refresh',
    positional: 'none',
    flags: [...SELECTION, 'json'],
    usage:
      "gsd-atlas rules refresh [--json] [--repo <dir>] [--cwd <dir>]   (at a terminal: reads Node's API data from nodejs.org again for the lines this repository declares, waits, and lists every source that failed; the setting providers.disabled turns the download off)",
  },
  {
    name: 'check',
    kind: 'check',
    request: 'check',
    positional: 'none',
    flags: [...SELECTION, 'staged', 'base', 'rules-dir', 'commit-hook', 'older', 'json'],
    usage:
      'gsd-atlas check [--staged | --base <commit>] [--rules-dir <folder>] [--commit-hook] [--older] [--json] [--repo <dir>] [--cwd <dir>]   (judge a change against the rules: what is staged, what differs from the merge base with a commit, or else the working tree against the last commit; exit 4 on a rule break, 5 when no rule that applies could be checked)',
  },
  {
    name: 'git-hook install',
    kind: 'git-hook',
    request: 'git_hook_install',
    positional: 'none',
    flags: [...SELECTION],
    usage:
      'gsd-atlas git-hook install [--repo <dir>] [--cwd <dir>]   (installs a pre-commit hook that judges each commit against the rules, where the repository has no hook and no hook manager; else it prints the text to add and changes nothing)',
  },
  {
    name: 'lang list',
    kind: 'lang',
    positional: 'none',
    flags: [...ROOT_FLAGS],
    usage: 'gsd-atlas lang list [root flags]',
  },
  {
    name: 'lang test',
    kind: 'lang',
    positional: 'none',
    flags: [...ROOT_FLAGS],
    usage: 'gsd-atlas lang test <module-folder>|<module-id> [root flags]',
  },
];

/** A word after `rules` that is none of these stays a positional of `rules`, which takes none. */
const RULES_SUBCOMMANDS: readonly string[] = ['allow', 'lower', 'approve', 'refresh'];

/** The command the leading positionals name, and the positionals that remain for it; undefined for an unknown one. */
export function resolveCommand(positionals: readonly string[]): { readonly command: Command; readonly rest: readonly string[] } | undefined {
  const [first, second] = positionals;
  if (first === undefined) return undefined;
  const two =
    first === 'lang' ||
    (first === 'profile' && second === 'confirm') ||
    (first === 'git-hook' && second === 'install') ||
    (first === 'rules' && RULES_SUBCOMMANDS.includes(second ?? ''));
  const words = two ? 2 : 1;
  const name = words === 2 ? `${first} ${second ?? ''}` : first;
  const command = COMMANDS.find((candidate) => candidate.name === name);
  return command === undefined ? undefined : { command, rest: positionals.slice(words) };
}

/** The first flag the user gave that this command does not use, or undefined. */
export function unusedFlag(command: Command, values: FlagValues): FlagName | undefined {
  const allowed: ReadonlySet<string> = new Set(command.flags);
  const given = (Object.keys(values) as FlagName[]).filter((flag) => values[flag] !== undefined);
  return given.find((flag) => !allowed.has(flag));
}

export type InputResult =
  | { readonly ok: true; readonly input: Record<string, unknown> }
  | { readonly ok: false; readonly message: string };

const refuse = (message: string): InputResult => ({ ok: false, message });

/** Why a schema refused an input, on one line. */
function invalid(error: { readonly issues: ReadonlyArray<{ readonly path: readonly PropertyKey[]; readonly message: string }> }): string {
  const issues = error.issues.map((issue) => {
    const where = issue.path.length === 0 ? 'arguments' : issue.path.map(String).join('.');
    return `${where}: ${issue.message}`;
  });
  return `invalid arguments: ${issues.join('; ')}`;
}

/** A whole number from a flag value, or a message naming the flag. */
function whole(flag: string, text: string): number | string {
  const value = Number(text);
  if (text.trim() === '' || !Number.isInteger(value)) return `--${flag} must be a whole number, got "${text}"`;
  return value;
}

function stringOf(value: string | boolean | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * The input object of a command's tool or request, from its flags and positionals. Relative `--repo` and `--cwd`
 * are resolved against the process working directory here, before the Host sees them. Numbers are parsed and
 * checked to be whole; everything else is validated by the tool's own schema (tool commands) or checked below
 * (index commands). A failure is a usage error with a one-line reason.
 */
export function inputFromFlags(
  command: Command,
  values: FlagValues,
  positionals: readonly string[],
  io: { readonly cwd: string },
): InputResult {
  const input: Record<string, unknown> = {};

  if (command.positional === 'name') {
    if (positionals.length !== 1) return refuse(`${command.name} needs exactly one symbol name`);
    input['name'] = positionals[0];
  } else if (command.positional === 'task') {
    if (positionals.length > 1) return refuse(`${command.name} takes at most one task`);
    const task = positionals[0] ?? 'all';
    if (!(MAINTAIN_TASKS as readonly string[]).includes(task)) {
      return refuse(`unknown task "${task}" (expected ${MAINTAIN_TASKS.join(', ')})`);
    }
    if (values.full === true && !FULL_TASKS.has(task)) {
      return refuse('--full applies only to maintain compact and maintain all');
    }
    input['task'] = task;
    if (values.full === true) input['full'] = true;
  } else if (command.positional === 'tool name') {
    const [tool, name, ...extra] = positionals;
    if (tool === undefined || !(HISTORY_TOOLS as readonly string[]).includes(tool)) {
      return refuse(`${command.name} needs a tool (${HISTORY_TOOLS.join(', ')}) and a symbol name`);
    }
    if (name === undefined || extra.length > 0) return refuse(`${command.name} ${tool} needs exactly one symbol name`);
    input['tool'] = tool;
    input['name'] = name;
    const at = stringOf(values.at);
    if (at === undefined) return refuse(`${command.name} needs --at <revision>`);
    if (at === '' || at.startsWith('-')) return refuse('--at must be a revision name or commit id, not an option');
    input['at'] = at;
  } else if (command.positional === 'handle') {
    const [given, ...extra] = positionals;
    if (given === undefined || extra.length > 0) return refuse(`${command.name} needs exactly one handle or answer id`);
    // An answer id has one fixed shape; anything else is a handle, which the store alone parses.
    input[ANSWER_ID_PATTERN.test(given) ? 'answer_id' : 'handle'] = given;
  } else if (command.positional === 'value') {
    const value = positionals[0];
    if (positionals.length !== 1 || value === undefined || !(RATING_VALUES as readonly string[]).includes(value)) {
      return refuse(`${command.name} needs exactly one of ${RATING_VALUES.join(', ')}`);
    }
    // At most one scope; with none, the newest answer (--last).
    const scopes = [values.session === true ? 'session' : undefined, values.feature !== undefined ? 'feature' : undefined, values.last === true ? 'last' : undefined].filter(
      (scope): scope is string => scope !== undefined,
    );
    if (scopes.length > 1) return refuse('choose one scope: --session, --feature <name> or --last');
    input['value'] = value;
    if (values.session === true) {
      input['scope'] = 'session';
    } else if (values.feature !== undefined) {
      const feature = stringOf(values.feature) ?? '';
      if (!(RATING_FEATURES as readonly string[]).includes(feature)) {
        return refuse(`--feature must be one of ${RATING_FEATURES.join(', ')}`);
      }
      input['scope'] = 'feature';
      input['feature'] = feature;
    } else {
      input['scope'] = 'answer';
    }
  } else if (command.positional === 'intent') {
    const [intent, ...extra] = positionals;
    if (intent === undefined || extra.length > 0 || !ASK_INTENTS.includes(intent)) {
      return refuse(`${command.name} needs exactly one intent (${ASK_INTENTS.join(', ')})`);
    }
    input['intent'] = intent;
  } else if (command.positional === 'none' && positionals.length > 0) {
    return refuse(`${command.name} takes no arguments`);
  }

  const repo = stringOf(values.repo);
  if (repo !== undefined) input['repo'] = path.resolve(io.cwd, repo);
  const cwd = stringOf(values.cwd);
  if (cwd !== undefined) input['cwd'] = path.resolve(io.cwd, cwd);

  for (const [flag, field] of [
    ['budget', 'budget_tokens'],
    ['limit', 'limit'],
    ['depth', 'depth'],
  ] as const) {
    const text = stringOf(values[flag]);
    if (text === undefined) continue;
    const value = whole(flag, text);
    if (typeof value === 'string') return refuse(value);
    input[field] = value;
  }

  for (const flag of ['more', 'kind', 'mode', 'question', 'cursor', 'since', 'rule'] as const) {
    const text = stringOf(values[flag]);
    if (text !== undefined) input[flag] = text;
  }
  const paths = Array.isArray(values.path) ? values.path : [];
  if (command.kind === 'guide') {
    if (paths.length > 0) input['paths'] = [...paths];
    if (Array.isArray(values.symbol)) input['symbols'] = [...values.symbol];
  } else if (paths.length > 0) {
    input['path'] = paths.at(-1);
  }
  if (Array.isArray(values.fresh)) input['fresh'] = [...values.fresh];

  if (command.request === 'status') {
    const since = stringOf(values.since) ?? DEFAULT_SINCE;
    if (!SINCE.test(since)) return refuse(`--since must be a count and a unit, such as 30m, 12h or 7d, got "${since}"`);
    input['since'] = since;
  }

  if (command.kind === 'tool') return validateTool(command, input);
  if (command.kind === 'guide') return validateGuide(input);
  if (command.kind === 'history') return validateHistory(command, input);
  return { ok: true, input };
}

/**
 * Check a history command's tool arguments against the schema the MCP server publishes for that tool. `at` and
 * `path` are history's own (the commit, and the one file to read), so the tool's schema never sees them.
 */
function validateHistory(command: Command, input: Record<string, unknown>): InputResult {
  const definition = TOOLS.find((tool) => tool.name === `code_${String(input['tool'])}`);
  if (definition === undefined) return refuse(`${command.name} has no tool definition for ${String(input['tool'])}`);
  const { tool: _tool, at: _at, path: _path, ...toolInput } = input;
  const checked = definition.inputSchema.safeParse(toolInput);
  if (checked.success) return { ok: true, input };
  return refuse(invalid(checked.error));
}

/** Check a tool command's input against the schema the MCP server publishes for the same tool. */
function validateTool(command: Command, input: Record<string, unknown>): InputResult {
  const definition = TOOLS.find((tool) => tool.name === command.tool);
  if (definition === undefined) return refuse(`${command.name} has no tool definition`);
  // `--cwd` only chooses the directory inside the repository; the tools whose schema is `repo` alone do not list it.
  const { cwd: _cwd, ...withoutCwd } = input;
  const checked = definition.inputSchema.safeParse(command.tool === 'atlas_status' ? withoutCwd : input);
  if (checked.success) return { ok: true, input };
  return refuse(invalid(checked.error));
}

/**
 * The input of a Guide tool, from `ask`'s: the directory `--repo` or `--cwd` named becomes the worktree, and the rest is
 * checked against the schema the MCP server publishes for the same tool.
 */
function validateGuide(input: Record<string, unknown>): InputResult {
  const { repo, cwd, intent, ...given } = input;
  const worktree = repo ?? cwd;
  const asked = { ...given, ...(worktree === undefined ? {} : { worktree }) };
  const definition = GUIDE_TOOLS.find((tool) => tool.intent === intent);
  if (definition === undefined) return refuse(`ask has no tool definition for ${String(intent)}`);
  const checked = definition.inputSchema.safeParse(asked);
  return checked.success ? { ok: true, input: { ...asked, intent } } : refuse(invalid(checked.error));
}

/** `tell`'s input, the event it read, checked against the event schema, as the host checks it. */
export function tellInput(event: unknown): InputResult {
  const checked = tellEventSchema.safeParse(event);
  // The event is sent as it was read, not as the schema rebuilt it: an MCP call's arguments are not rewritten either.
  return checked.success ? { ok: true, input: event as Record<string, unknown> } : refuse(invalid(checked.error));
}

/** The Request a command sends for `input`. A tool or Guide command uses the builder the MCP adapter uses. */
export function requestFor(command: Command, input: Record<string, unknown>): Request {
  if (command.kind === 'tool' && command.tool !== undefined) return buildRequest(command.tool, input);
  if (command.name === 'tell') return buildGuideRequest('atlas_tell', input);
  if (command.kind === 'guide') {
    const { intent, ...asked } = input;
    return buildGuideRequest(`atlas_${String(intent)}` as GuideToolName, asked);
  }
  if (command.kind === 'history') {
    // As for a tool request, the budget rides at the request level and everything else stays in `args`.
    const { budget_tokens: budget, ...args } = input;
    return { protocol: PROTOCOL_VERSION, kind: 'history', args, ...(typeof budget === 'number' ? { budget_tokens: budget } : {}) };
  }
  return { protocol: PROTOCOL_VERSION, kind: command.request ?? command.name, args: input };
}
