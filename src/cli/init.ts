/**
 * `gsd-atlas init`: register the stdio MCP server at user scope for each detected agent host, install Atlas's skills
 * for the hosts whose user skill folder is known, and its hooks for Claude Code and Codex. `--remove` takes out what init
 * put there, and nothing else. A host whose target is `onlyWhenNamed` is changed only when `--agent` names it; a run
 * without `--agent` reads its file, to say how to ask for it or that the entry is still there, and writes nothing.
 *
 * Safety rules (HST-04, trust-boundaries ADR): every path comes from the injected home and user directories and from
 * `CODEX_HOME`, never from the working directory, so no repository configuration is written; a config file that
 * does not parse is refused untouched; init edits files only and launches no program. The home
 * directory, working directory, platform, environment and launch command are all injected (the bin
 * supplies them), so tests use a temporary home. Imports node: built-ins and `host-client` only (adapter rule).
 */
import { chmod, lstat, readFile, realpath, rm, stat } from 'node:fs/promises';
import path from 'node:path';

import {
  HOOK_TOKEN_FILE,
  drainResidentHost,
  ensureTokens,
  hookPortOf,
  hookPortRangeOf,
  loadUserConfig,
  rotateHookToken,
  writeHookPortSetting,
} from '../host-client/index.ts';
import type { Diagnostic, HostPaths } from '../host-client/index.ts';
import { codexHooksFile, hasInlineCodexHooks, holdsCodexHooks, removeCodexHooks, renderCodexHooks } from './init-codex-hooks.ts';
import { BACKUP_SUFFIX, ConfigChangedError, ConfigInUseError, detectHomeFile, readUserFile, writeUserFile } from './init-files.ts';
import type { UserFile, WriteOptions } from './init-files.ts';
import { HOOK_TIMEOUTS_S, HOOK_TOKEN_ENV, holdsAtlasHooks, renderClaudeHooks } from './init-hooks.ts';
import type { TokenDelivery } from './init-hooks.ts';
import { HOOK_PORT_RANGE, pickHookPort } from './init-port.ts';
import type { AllowedPorts } from './init-port.ts';
import { installSkills, removeSkills } from './init-skills.ts';
import { SERVER_NAME, TARGETS } from './init-targets.ts';
import type { AgentId, McpLaunch, RenderResult, Target } from './init-targets.ts';

export const INIT_SCHEMA = 'gsd-atlas.init/1';

/** The Host's answer about the repository around the working directory (see `indexState` below). */
export type IndexState =
  | { readonly kind: 'indexed' }
  | { readonly kind: 'not_indexed'; readonly repo: string }
  | { readonly kind: 'unknown' };

/** What installing Atlas into Claude Code needs besides the MCP launch command. The bin supplies it. */
export interface ClaudeInstall {
  /** The package's `skills` folder. */
  readonly skillsDir: string;
  /** The absolute path of the `gsd-atlas` entry the command hooks run, with the Node of `mcp.command`. */
  readonly cliEntry: string;
  /** The Atlas user directory, whose configuration holds the hook port. */
  readonly userDir: string;
  /** Where the resident host of this user keeps its tokens and socket. */
  readonly hostPaths: HostPaths;
  /** TEST ONLY: chooses the port of a user who has none, in their range when they set one. Default `pickHookPort`. */
  readonly pickPort?: (range?: AllowedPorts) => Promise<number | undefined>;
  /** How the HTTP hook gets its token. Default `literal` (team decision). */
  readonly tokenDelivery?: TokenDelivery;
}

/** Everything init needs from the outside world. Of `env`, init reads only `CODEX_HOME`. */
export interface InitEnvironment {
  readonly home: string;
  readonly cwd: string;
  readonly platform: NodeJS.Platform;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The launch command to register: the node executable and the absolute path of the gsd-atlas-mcp entry. */
  readonly mcp: McpLaunch;
  /**
   * Read when Claude Code is to be changed, and for `cliEntry` when the Codex hooks are written. Absent: init changes
   * nothing of Claude Code but its MCP entry, and writes no Codex hooks.
   */
  readonly claude?: () => ClaudeInstall;
  /** The package's `skills` folder, for the hosts besides Claude Code. Absent: no skills are copied or removed for them. */
  readonly skillsSource?: string;
  /**
   * Asks the Host whether the repository around `cwd` has an index. Supplied by the CLI from its HostClient; init
   * never launches a program, and it calls this only when it registered something, it is not a dry run and a `.git`
   * entry exists above the working directory. Absent: the file-system probe alone decides.
   */
  readonly indexState?: (cwd: string) => Promise<IndexState>;
  /** TEST ONLY: called with the config file path just before it is written (never on a dry run). */
  readonly beforeWrite?: (file: string) => void | Promise<void>;
  /** TEST ONLY: called after the temp file is written and before the final compare and the rename. */
  readonly afterTemp?: (file: string) => void | Promise<void>;
  /** TEST ONLY: replaces the final rename, so a test can script the error the operating system gives. */
  readonly renameFile?: (from: string, to: string) => Promise<void>;
}

export interface InitOptions {
  readonly dryRun: boolean;
  readonly agents: readonly AgentId[] | 'all';
  /** Take out what init put there. Default false. */
  readonly remove?: boolean;
  /** The port to save for the hooks, instead of the saved or a chosen one. */
  readonly hookPort?: number;
  /** Replace the hook token. Default false. */
  readonly rotateHookToken?: boolean;
}

export type InitAction = 'created' | 'updated' | 'unchanged' | 'removed' | 'skipped' | 'refused';

export interface InitHostResult {
  readonly agent: AgentId;
  readonly file: string;
  readonly action: InitAction;
  readonly reason?: string;
}

/** A file of an agent host, besides the MCP entry's, that init wrote, would write or could not. */
export interface InitFileResult {
  readonly agent: AgentId;
  readonly file: string;
  readonly action: InitAction;
  /** What the action did to the file, or would do. */
  readonly change: string;
  readonly reason?: string;
}

/** The init envelope. `data` is always present (unlike a host Envelope) because a refusal still lists every host. */
export interface InitEnvelope {
  readonly schema: typeof INIT_SCHEMA;
  readonly ok: boolean;
  readonly data: { readonly dryRun: boolean; readonly hosts: readonly InitHostResult[]; readonly files: readonly InitFileResult[] };
  readonly diagnostics: readonly Diagnostic[];
}

export interface InitResult {
  readonly envelope: InitEnvelope;
  readonly exitCode: number;
  /** Human lines for stderr, without line terminators. */
  readonly stderrLines: readonly string[];
}

const CONFIG_CHANGED = 'config_changed_during_init: the file changed while init was running, so nothing was written; run init again';

const EXIT_OK = 0;
const EXIT_FAILURE = 2;

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The launch command must be absolute paths: a PATH lookup or a free-form string is never registered (T-02-74). */
function launchProblem(env: InitEnvironment): string | null {
  const isAbsolute = env.platform === 'win32' ? path.win32.isAbsolute : path.posix.isAbsolute;
  const last = env.mcp.args.at(-1);
  if (!isAbsolute(env.mcp.command)) {
    return `the MCP launch command must be an absolute path, got "${env.mcp.command}"`;
  }
  if (last !== undefined && !isAbsolute(last)) {
    return `the MCP server entry must be an absolute path, got "${last}"`;
  }
  return null;
}

interface HostOutcome {
  readonly result: InitHostResult;
  readonly stderr: readonly string[];
}

/** Write `text` over what init read. Returns why nothing was written, or null. */
async function writeConfig(
  file: string,
  text: string,
  existing: UserFile | null,
  env: InitEnvironment,
  extra: Partial<WriteOptions> = {},
): Promise<string | null> {
  try {
    await env.beforeWrite?.(file);
    await writeUserFile(file, text, {
      bom: existing?.bom ?? false,
      expected: existing === null ? { absent: true } : { digest: existing.digest },
      ...(env.afterTemp === undefined ? {} : { afterTemp: env.afterTemp }),
      ...(env.renameFile === undefined ? {} : { renameFile: env.renameFile }),
      ...extra,
    });
    return null;
  } catch (error) {
    if (error instanceof ConfigChangedError) {
      return CONFIG_CHANGED;
    }
    if (error instanceof ConfigInUseError) {
      return `config_in_use: the config file could not be replaced because another process holds it open, or its folder is not writable (${error.errno}); nothing was changed; close the program that uses it and run init again`;
    }
    return `could not write the file: ${reasonOf(error)}`;
  }
}

/** Register the MCP server with one host, or with `remove` take its entry out. */
async function registerWith(target: Target, options: InitOptions, env: InitEnvironment): Promise<HostOutcome> {
  const file = target.file(env.home, env.env);
  const remove = options.remove === true;
  const done = (action: InitAction, reason?: string, stderr: readonly string[] = []): HostOutcome => ({
    result: { agent: target.agent, file, action, ...(reason === undefined ? {} : { reason }) },
    stderr,
  });
  const refuse = (reason: string): HostOutcome =>
    done('refused', reason, [`gsd-atlas: init ${target.agent}: refused ${file}: ${reason}`]);

  let existing: UserFile | null = null;
  try {
    const detection = await target.detect(env.home, env.env);
    if (detection === 'none') {
      return done('skipped', 'not_detected');
    }
    if (detection === 'unusable') {
      return refuse('the path exists but is not a regular file');
    }
    if (detection === 'file') {
      const read = await readUserFile(file);
      if (!read.ok) {
        return refuse(read.reason);
      }
      existing = read.file;
    } else if (remove) {
      return done('skipped', 'not_registered');
    } else if (!target.createsFile) {
      const lines = [`gsd-atlas: init ${target.agent}: ${file} was not found; the host creates it itself, so register by hand with:`];
      if (target.manualCommand !== undefined) {
        lines.push(target.manualCommand(env.mcp, env.platform));
      }
      return done('skipped', 'config_not_found', lines);
    }
  } catch (error) {
    return refuse(`could not read the file: ${reasonOf(error)}`);
  }

  let rendered: RenderResult;
  if (!remove) {
    rendered = target.render(existing, env.mcp);
  } else if (existing !== null) {
    rendered = target.remove(existing);
  } else {
    return done('skipped', 'not_registered');
  }
  if (rendered.kind === 'refused') {
    return refuse(rendered.reason);
  }
  if (!rendered.changed) {
    return done('unchanged');
  }
  // `CODEX_HOME` can name a folder of a repository, which init never writes.
  const repository = !remove && target.agent === 'codex' ? await repositoryCodexFolder(env.home, file) : null;
  if (repository !== null) {
    return refuse(
      `settings_in_repository: this file is in the .codex folder of the repository at ${repository}, which init never writes; point CODEX_HOME or the link at a folder of your own, then run init again`,
    );
  }
  if (!options.dryRun) {
    const refusal = await writeConfig(file, rendered.text, existing, env);
    if (refusal !== null) {
      return refuse(refusal);
    }
  }
  if (remove) {
    return done('removed');
  }
  return done(existing === null ? 'created' : 'updated');
}

/**
 * The git COMMON directory for a git directory: a linked worktree's git directory holds a `commondir`
 * file (relative to it, or absolute) naming the main one; any other git directory is its own.
 */
async function commonGitDir(gitDir: string): Promise<string> {
  const text = await readFile(path.join(gitDir, 'commondir'), 'utf8').catch(() => null);
  const line = text?.split(/\r?\n/, 1)[0]?.trim();
  return line === undefined || line === '' ? gitDir : path.resolve(gitDir, line);
}

/**
 * The working tree root and git directory of the repository `cwd` is inside, found by looking for a `.git` entry
 * upwards, without running git. Null when there is none, or the entry is a file that does not point at a git directory.
 */
async function findRepository(cwd: string): Promise<{ readonly dir: string; readonly gitDir: string } | null> {
  let dir = cwd;
  for (;;) {
    const dotGit = path.join(dir, '.git');
    let info;
    try {
      info = await lstat(dotGit);
    } catch {
      info = null;
    }
    if (info !== null) {
      let gitDir: string | null = null;
      if (info.isDirectory()) {
        gitDir = dotGit;
      } else if (info.isFile()) {
        // A linked worktree: `.git` is a file reading `gitdir: <path>`.
        const pointer = /^gitdir:\s*(.+?)\s*$/m.exec(await readFile(dotGit, 'utf8').catch(() => ''));
        gitDir = pointer?.[1] === undefined ? null : path.resolve(dir, pointer[1]);
      }
      return gitDir === null ? null : { dir, gitDir };
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return null;
    }
    dir = parent;
  }
}

/** What the Host said about the working directory's repository; `unknown` for an error, a rejected call or any reply init does not understand. */
async function hostIndexState(indexState: (cwd: string) => Promise<IndexState>, cwd: string): Promise<IndexState> {
  try {
    return await indexState(cwd);
  } catch {
    return { kind: 'unknown' };
  }
}

/**
 * The repository root to name in the `gsd-atlas build` hint, or null when no hint is due. Nothing is asked unless a
 * `.git` entry exists above `cwd`. The Host decides when it can (it applies the same store-location rules as every
 * read request, so a store kept in the cache directory, a synced folder or `store.dir` is seen). When there is no
 * `indexState` function, or the Host cannot answer, the common git directory is probed for a `gsd-atlas` folder,
 * which cannot see those other locations; the hint is worded not to claim the repository has no index.
 */
async function repoWithoutIndex(env: InitEnvironment): Promise<string | null> {
  const found = await findRepository(env.cwd);
  if (found === null) {
    return null;
  }
  if (env.indexState !== undefined) {
    const state = await hostIndexState(env.indexState, env.cwd);
    if (state.kind === 'indexed') {
      return null;
    }
    if (state.kind === 'not_indexed') {
      return state.repo;
    }
  }
  const common = await commonGitDir(found.gitDir);
  return (await detectHomeFile(path.join(common, 'gsd-atlas'))) === 'missing' ? found.dir : null;
}

/** The files of one agent host that init worked on besides its MCP entry, and what to say about them. */
interface FilesOutcome {
  readonly files: readonly InitFileResult[];
  readonly stderr: readonly string[];
  readonly diagnostics: readonly Diagnostic[];
}

/** One `refused` line and diagnostic for each file that was refused. */
function reportRefused(files: readonly InitFileResult[]): Pick<FilesOutcome, 'stderr' | 'diagnostics'> {
  const refused = files.filter((each) => each.action === 'refused');
  return {
    stderr: refused.map((each) => `gsd-atlas: init ${each.agent}: refused ${each.file}: ${each.reason ?? 'refused'}`),
    diagnostics: refused.map((each) => ({
      code: 'config_refused',
      severity: 'error',
      message: `${each.agent}: ${each.reason ?? 'refused'}`,
      subject: each.file,
    })),
  };
}

const HOOK_TOKEN = /^[0-9a-f]{64}$/;
/** Stands for a token that is not made yet, or that rotation will replace, while init only renders. */
const UNMADE_TOKEN = '0'.repeat(64);

const fileResult = (agent: AgentId, file: string, action: InitAction, change: string, reason?: string): InitFileResult => ({
  agent,
  file,
  action,
  change,
  ...(reason === undefined ? {} : { reason }),
});

const claudeFile = (file: string, action: InitAction, change: string, reason?: string): InitFileResult =>
  fileResult('claude', file, action, change, reason);

/** Copy Atlas's skills into the user skill folder of `target`, or with `remove` delete them. */
async function changeSkills(target: Target, options: InitOptions, env: InitEnvironment, sourceDir: string): Promise<InitFileResult[]> {
  const skillsDir = target.skillsDir?.(env.home);
  if (skillsDir === undefined) return [];
  const where = { skillsDir, dryRun: options.dryRun };
  const remove = options.remove === true;
  const skills = remove ? await removeSkills(where) : await installSkills({ ...where, sourceDir });
  const change = remove ? 'removed the skill folder' : 'installed the skill folder';
  return skills.map((skill) => fileResult(target.agent, skill.file, skill.action, change, skill.reason));
}

/** A file of Claude Code that init will not work with. Found before anything of Claude Code is written. */
class Refusal {
  readonly file: string;
  readonly reason: string;
  /** What the person asked for on the command line can not be, so the run writes nothing for any host. */
  readonly stopsRun: boolean;
  constructor(file: string, reason: string, stopsRun = false) {
    this.file = file;
    this.reason = reason;
    this.stopsRun = stopsRun;
  }
}

/** The hook settings init is about to write. */
interface HookPlan {
  readonly settings: string;
  readonly existing: UserFile | null;
  readonly delivery: TokenDelivery;
  /** The port saved in the user configuration now. */
  readonly saved: number | undefined;
  /** The port to save. Undefined only on a dry run that would have to choose one. */
  readonly port: number | undefined;
  /** The range the person allows the port to be, when they set one. */
  readonly range: AllowedPorts | undefined;
}

type ClaudePlan =
  /** Nothing of Claude Code is changed besides the MCP entry. `note` says why, when that is worth saying. */
  | { readonly kind: 'none'; readonly note?: string }
  | { readonly kind: 'refused'; readonly refusal: Refusal }
  /** `hooks` is null where no resident host can serve them. */
  | { readonly kind: 'install'; readonly install: ClaudeInstall; readonly hooks: HookPlan | null }
  | { readonly kind: 'remove'; readonly install: ClaudeInstall; readonly settings: string; readonly existing: UserFile | null };

const settingsFile = (env: InitEnvironment): string => path.join(env.home, '.claude', 'settings.json');
const configFile = (install: ClaudeInstall): string => path.join(install.userDir, 'config.json');

async function readSettings(file: string): Promise<UserFile | null | Refusal> {
  const kind = await detectHomeFile(file);
  if (kind === 'missing') return null;
  if (kind !== 'file') return new Refusal(file, 'the path exists but is not a regular file');
  const read = await readUserFile(file);
  return read.ok ? read.file : new Refusal(file, read.reason);
}

/** Where `file` really is, whether or not it exists yet. */
async function realLocation(file: string): Promise<string> {
  return realpath(file).catch(async () => path.join(await realpath(path.dirname(file)), path.basename(file)));
}

/** The repository a link in the settings path leads into, or null. A token written there could be committed. */
async function repositoryBehindLink(home: string, file: string): Promise<string | null> {
  const real = await realLocation(file);
  if (real === path.join(await realpath(home), '.claude', 'settings.json')) return null;
  return (await findRepository(path.dirname(real)))?.dir ?? null;
}

/** The hook token in the token file; undefined when there is no file yet. */
async function readHookToken(file: string): Promise<string | undefined | Refusal> {
  let text: string;
  try {
    text = (await readFile(file, 'utf8')).trim();
  } catch (error) {
    if ((error as { readonly code?: unknown }).code === 'ENOENT') return undefined;
    return new Refusal(file, `could not read the file: ${reasonOf(error)}`);
  }
  return HOOK_TOKEN.test(text) ? text : new Refusal(file, 'the file does not hold a token; delete it, then run init again');
}

function hookValues(install: ClaudeInstall, env: InitEnvironment, port: number, delivery: TokenDelivery, token: string) {
  return { port, tokenDelivery: delivery, token, nodePath: env.mcp.command, cliEntry: install.cliEntry, timeouts: HOOK_TIMEOUTS_S };
}

const rangeText = (range: AllowedPorts): string => `${String(range.from)} to ${String(range.to)}`;

const isAllowed = (port: number, range: AllowedPorts | undefined): boolean => range === undefined || (port >= range.from && port <= range.to);

/** The draw of a user who has no port that may be used. A string says why none was found. */
async function choosePort(install: ClaudeInstall, range: AllowedPorts | undefined): Promise<number | string> {
  const pick = install.pickPort ?? ((allowed?: AllowedPorts) => pickHookPort(allowed === undefined ? {} : { range: allowed }));
  const port = await pick(range);
  if (port !== undefined) return port;
  return range === undefined
    ? `no_free_hook_port: none of the ports tried between ${String(HOOK_PORT_RANGE.from)} and ${String(HOOK_PORT_RANGE.below - 1)} was free; give one with --hook-port`
    : `no_free_hook_port: none of the ports from ${rangeText(range)} was free; free one of them, or change host.hookPortRange in this file`;
}

/** Everything that can be wrong with the hooks is found here, and nothing is written. */
async function planHooks(options: InitOptions, env: InitEnvironment, install: ClaudeInstall): Promise<HookPlan | Refusal> {
  if (!path.isAbsolute(install.userDir)) {
    return new Refusal(install.userDir, 'the Atlas user directory must be an absolute path; check GSD_ATLAS_USER_DIR');
  }
  const settings = settingsFile(env);
  const existing = await readSettings(settings);
  if (existing instanceof Refusal) return existing;
  const delivery = install.tokenDelivery ?? 'literal';
  const repository = delivery === 'literal' ? await repositoryBehindLink(env.home, settings) : null;
  if (repository !== null) {
    return new Refusal(
      settings,
      `settings_in_repository: a link leads this file into the repository at ${repository}, so the hook token would be written there; replace the link with a file of your own, then run init again`,
    );
  }
  const loaded = loadUserConfig(install.userDir, {});
  const problem = loaded.diagnostics[0];
  if (problem !== undefined) {
    return new Refusal(configFile(install), `${problem.message} Fix the file, then run init again.`);
  }
  const saved = loaded.config.host?.hookPort;
  const range = hookPortRangeOf(loaded.config);
  if (options.hookPort !== undefined && range !== undefined && !isAllowed(options.hookPort, range)) {
    return new Refusal(
      configFile(install),
      `hook_port_outside_range: --hook-port ${String(options.hookPort)} is outside host.hookPortRange, ${rangeText(range)}; give a port inside it, or change the range`,
      true,
    );
  }
  // A saved port outside a range that was set later counts as none: another is drawn, saved and written into the hooks.
  let port = options.hookPort ?? (saved !== undefined && isAllowed(saved, range) ? saved : undefined);
  if (port === undefined && !options.dryRun) {
    const chosen = await choosePort(install, range);
    if (typeof chosen === 'string') return new Refusal(configFile(install), chosen);
    port = chosen;
  }
  const token = options.rotateHookToken === true ? undefined : await readHookToken(path.join(install.hostPaths.dir, HOOK_TOKEN_FILE));
  if (token instanceof Refusal) return token;
  const rendered = renderClaudeHooks(existing, hookValues(install, env, port ?? hookPortOf(loaded.config), delivery, token ?? UNMADE_TOKEN));
  if (rendered.kind === 'refused') return new Refusal(settings, rendered.reason);
  return { settings, existing, delivery, saved, port, range };
}

/** Decide what Claude Code gets, before the MCP entry is written: a refused file leaves all of Claude Code as it was. */
async function planClaude(options: InitOptions, env: InitEnvironment): Promise<ClaudePlan> {
  if (env.claude === undefined) return { kind: 'none' };
  const folder = path.join(env.home, '.claude');
  try {
    if (options.remove === true) {
      const settings = settingsFile(env);
      const existing = await readSettings(settings);
      if (existing instanceof Refusal) return { kind: 'refused', refusal: existing };
      const rendered = existing === null ? null : renderClaudeHooks(existing, { remove: true });
      if (rendered?.kind === 'refused') return { kind: 'refused', refusal: new Refusal(settings, rendered.reason) };
      return { kind: 'remove', install: env.claude(), settings, existing };
    }
    if ((await detectHomeFile(folder)) !== 'directory') {
      return { kind: 'none', note: `gsd-atlas: init claude: the skills and hooks were not installed, because ${folder} is not a folder` };
    }
    const install = env.claude();
    // The resident host has no transport on Windows yet, so hooks would call nothing and only expose a token.
    if (env.platform === 'win32') return { kind: 'install', install, hooks: null };
    const hooks = await planHooks(options, env, install);
    return hooks instanceof Refusal ? { kind: 'refused', refusal: hooks } : { kind: 'install', install, hooks };
  } catch (error) {
    return { kind: 'refused', refusal: new Refusal(folder, `could not read Claude Code's files: ${reasonOf(error)}`) };
  }
}

/** A running host reads its port once, when it starts, so a changed port needs it gone. None is started. */
async function drainAfterPortChange(install: ClaudeInstall, stderr: string[]): Promise<void> {
  const drained = await drainResidentHost(install.hostPaths);
  if (drained === 'draining') {
    stderr.push('gsd-atlas: init claude: the running Atlas host was asked to stop, because it reads the hook port only when it starts');
  } else if (drained === 'failed') {
    stderr.push('gsd-atlas: init claude: the running Atlas host could not be stopped; it listens on the old port until it exits');
  }
}

const describeWrite = (write: Exclude<ReturnType<typeof writeHookPortSetting>, { readonly ok: true }>): string =>
  `${write.code}: ${'reason' in write ? String(write.reason) : 'the user configuration could not be written'}`;

/** The settings file holds the token, so nobody but its owner may read it. */
async function keepFromOthers(file: string): Promise<void> {
  const { mode } = await stat(file);
  if ((mode & 0o077) !== 0) await chmod(file, mode & 0o700);
}

/** Make the tokens, save the port, rotate when asked, and write the hook entries. */
async function installHooks(
  options: InitOptions,
  env: InitEnvironment,
  install: ClaudeInstall,
  plan: HookPlan,
  files: InitFileResult[],
  stderr: string[],
): Promise<{ readonly portChanged: boolean }> {
  const config = configFile(install);
  const tokenFile = path.join(install.hostPaths.dir, HOOK_TOKEN_FILE);
  const rotate = options.rotateHookToken === true;
  const configExisted = (await detectHomeFile(config)) !== 'missing';
  let portChanged = plan.port === undefined || plan.port !== plan.saved;
  let port = plan.port ?? hookPortOf({});
  let token = UNMADE_TOKEN;
  if (options.dryRun) {
    const current = rotate ? undefined : await readHookToken(tokenFile);
    if (typeof current === 'string') token = current;
  } else {
    ensureTokens(install.hostPaths);
    const write = writeHookPortSetting(install.userDir, plan.port);
    if (!write.ok) {
      files.push(claudeFile(config, 'refused', 'save the hook port', describeWrite(write)));
      return { portChanged: false };
    }
    portChanged = write.status === 'written';
    if (rotate) rotateHookToken(install.hostPaths);
    const current = await readHookToken(tokenFile);
    if (typeof current !== 'string') {
      files.push(claudeFile(tokenFile, 'refused', 'read the hook token', 'the token file could not be read back'));
      return { portChanged };
    }
    token = current;
    // Read back, so that the URL and the host take the port from one place.
    port = hookPortOf(loadUserConfig(install.userDir, {}).config);
  }
  const portAction = !portChanged ? 'unchanged' : configExisted ? 'updated' : 'created';
  const within = plan.range === undefined ? undefined : rangeText(plan.range);
  const portChange =
    plan.port === undefined
      ? `choose a free hook port${within === undefined ? '' : ` from ${within}`} and save it`
      : `saved hook port ${String(plan.port)}${options.dryRun && within !== undefined ? `, in the range ${within}` : ''}`;
  files.push(claudeFile(config, portAction, portChange));
  if (rotate) files.push(claudeFile(tokenFile, 'updated', 'replaced the hook token'));

  const { settings, existing, delivery } = plan;
  const rendered = renderClaudeHooks(existing, hookValues(install, env, port, delivery, token));
  const change = 'installed the Atlas hooks';
  const literal = delivery === 'literal';
  // The token was rotated above, before the settings could still be refused.
  const stale =
    rotate && literal && !options.dryRun
      ? '; the hook token was already replaced, so the hooks in this file are rejected, and nothing is checked through them, until you run init again'
      : '';
  if (rendered.kind === 'refused') {
    files.push(claudeFile(settings, 'refused', change, `${rendered.reason}${stale}`));
    return { portChanged };
  }
  let refusal: string | null = null;
  if (!options.dryRun && rendered.changed) {
    // A file that already holds Atlas's hooks holds the token, so no copy of it is kept.
    refusal = await writeConfig(settings, rendered.text, existing, env, { ownerOnly: literal, backup: !holdsAtlasHooks(existing) });
  } else if (!options.dryRun && literal) {
    await keepFromOthers(settings);
  }
  const action = !rendered.changed ? 'unchanged' : existing === null ? 'created' : 'updated';
  files.push(refusal === null ? claudeFile(settings, action, change) : claudeFile(settings, 'refused', change, `${refusal}${stale}`));
  // No link leads here, or the plan would have refused it; the folder itself may still be a checkout, such as of dotfiles.
  const repository = literal && refusal === null ? await findRepository(path.dirname(await realLocation(settings))) : null;
  if (repository !== null) {
    stderr.push(
      `gsd-atlas: init claude: warning: ${settings} holds the hook token and is inside the repository at ${repository.dir}, so it may be committed; keep it out of commits, and if it was committed replace the token with --rotate-hook-token`,
    );
  }
  if (!literal && !options.dryRun) {
    const quoted = `'${tokenFile.replaceAll("'", "'\\''")}'`;
    stderr.push(`gsd-atlas: init claude: start Claude Code from a shell that ran: export ${HOOK_TOKEN_ENV}="$(cat ${quoted})"`);
  }
  return { portChanged };
}

/** Take Atlas's hook entries out of the settings. */
async function removeHooks(
  options: InitOptions,
  env: InitEnvironment,
  settings: string,
  existing: UserFile | null,
  files: InitFileResult[],
): Promise<void> {
  if (existing === null) return;
  // The copy init made before it first changed the file says which empty lists were the person's.
  const original = await readFile(`${await realLocation(settings)}${BACKUP_SUFFIX}`, 'utf8').catch(() => undefined);
  const rendered = renderClaudeHooks(existing, { remove: true, ...(original === undefined ? {} : { original }) });
  const change = 'removed the Atlas hooks';
  if (rendered.kind === 'refused') {
    files.push(claudeFile(settings, 'refused', change, rendered.reason));
    return;
  }
  const refusal = rendered.changed && !options.dryRun ? await writeConfig(settings, rendered.text, existing, env, { backup: false }) : null;
  if (refusal !== null) files.push(claudeFile(settings, 'refused', change, refusal));
  else files.push(claudeFile(settings, rendered.changed ? 'removed' : 'unchanged', change));
}

/** Take the hook port out of the user configuration, so that a later install chooses a new one. */
function removePort(options: InitOptions, install: ClaudeInstall, files: InitFileResult[], stderr: string[]): { readonly portChanged: boolean } {
  const config = configFile(install);
  const loaded = path.isAbsolute(install.userDir) ? loadUserConfig(install.userDir, {}) : undefined;
  if (loaded === undefined || loaded.diagnostics.length > 0) {
    stderr.push(`gsd-atlas: init claude: the hook port was not taken out of ${config}, because Atlas cannot read that configuration`);
    return { portChanged: false };
  }
  if (loaded.config.host?.hookPort === undefined) return { portChanged: false };
  const change = 'removed the hook port';
  if (!options.dryRun) {
    const write = writeHookPortSetting(install.userDir, undefined);
    if (!write.ok) {
      files.push(claudeFile(config, 'refused', change, describeWrite(write)));
      return { portChanged: false };
    }
  }
  files.push(claudeFile(config, 'removed', change));
  return { portChanged: true };
}

/** What Claude Code gets besides the MCP entry: the hooks and the skills, or with `remove` neither. */
async function changeClaude(
  target: Target,
  options: InitOptions,
  env: InitEnvironment,
  plan: Extract<ClaudePlan, { readonly kind: 'install' | 'remove' }>,
): Promise<FilesOutcome> {
  const files: InitFileResult[] = [];
  const stderr: string[] = [];
  let portChanged = false;
  try {
    if (plan.kind === 'remove') {
      await removeHooks(options, env, plan.settings, plan.existing, files);
      ({ portChanged } = removePort(options, plan.install, files, stderr));
    } else if (plan.hooks === null) {
      files.push(claudeFile(settingsFile(env), 'skipped', 'install the Atlas hooks', 'unsupported_platform'));
    } else {
      ({ portChanged } = await installHooks(options, env, plan.install, plan.hooks, files, stderr));
    }
  } catch (error) {
    files.push(claudeFile(settingsFile(env), 'refused', 'change the Atlas hooks', `could not change the hooks: ${reasonOf(error)}`));
  }
  files.push(...(await changeSkills(target, options, env, plan.install.skillsDir)));
  if (portChanged && !options.dryRun && env.platform !== 'win32') {
    await drainAfterPortChange(plan.install, stderr);
  }
  const refused = reportRefused(files);
  return { files, stderr: [...refused.stderr, ...stderr], diagnostics: refused.diagnostics };
}

type CodexPlan =
  /** No hook of Codex's is touched. `note` says why, when that is worth saying. */
  | { readonly kind: 'none'; readonly note?: string }
  | { readonly kind: 'refused'; readonly refusal: Refusal }
  /** No resident host can serve the hooks here. */
  | { readonly kind: 'unsupported'; readonly file: string }
  | { readonly kind: 'install'; readonly file: string; readonly existing: UserFile | null; readonly text: string; readonly changed: boolean }
  | { readonly kind: 'remove'; readonly file: string; readonly existing: UserFile };

/** The repository whose `.codex` folder `file` is really in, or null. The person's own `~/.codex` is none. */
async function repositoryCodexFolder(home: string, file: string): Promise<string | null> {
  const folder = path.dirname(await realLocation(file));
  if (path.basename(folder) !== '.codex' || folder === path.join(await realpath(home), '.codex')) return null;
  return (await findRepository(path.dirname(folder)))?.dir ?? null;
}

/** Decide what happens to the Codex hooks, before the MCP entry is written: a refused file leaves all of Codex as it was. */
async function planCodex(options: InitOptions, env: InitEnvironment): Promise<CodexPlan> {
  const where = codexHooksFile(env);
  if ('refused' in where) return { kind: 'refused', refusal: new Refusal(where.given, where.refused) };
  const { file } = where;
  const folder = path.dirname(file);
  const remove = options.remove === true;
  try {
    if ((await detectHomeFile(folder)) !== 'directory') {
      // No `~/.codex` only says that Codex is not there. A folder `CODEX_HOME` names is worth a word.
      if (remove || folder === path.join(env.home, '.codex')) return { kind: 'none' };
      return { kind: 'none', note: `gsd-atlas: init codex: the hooks were not installed, because ${folder} is not a folder` };
    }
    const install = remove ? undefined : env.claude?.();
    if (!remove && install === undefined) return { kind: 'none' };
    if (!remove && env.platform === 'win32') return { kind: 'unsupported', file };
    const existing = await readSettings(file);
    if (existing instanceof Refusal) return { kind: 'refused', refusal: existing };

    let plan: Extract<CodexPlan, { readonly kind: 'install' | 'remove' }>;
    let changes: boolean;
    if (install === undefined) {
      if (existing === null) return { kind: 'none' };
      const rendered = removeCodexHooks(existing);
      if (rendered.kind === 'refused') return { kind: 'refused', refusal: new Refusal(file, rendered.reason) };
      changes = rendered.changed;
      plan = { kind: 'remove', file, existing };
    } else {
      const rendered = renderCodexHooks(existing, { nodePath: env.mcp.command, cliEntry: install.cliEntry });
      if (rendered.kind === 'refused') return { kind: 'refused', refusal: new Refusal(file, rendered.reason) };
      changes = rendered.changed;
      plan = { kind: 'install', file, existing, text: rendered.text, changed: rendered.changed };
    }
    const repository = changes ? await repositoryCodexFolder(env.home, file) : null;
    if (repository === null) return plan;
    const reason = `hooks_in_repository: this file is in the .codex folder of the repository at ${repository}, which init never writes; point CODEX_HOME or the link at a folder of your own, then run init again`;
    return { kind: 'refused', refusal: new Refusal(file, reason) };
  } catch (error) {
    return { kind: 'refused', refusal: new Refusal(file, `could not read Codex's files: ${reasonOf(error)}`) };
  }
}

/** What a person still has to know once the Codex hooks are in place. */
async function codexNotes(file: string): Promise<string[]> {
  const notes = ['gsd-atlas: init codex: open Codex, run /hooks and trust the Atlas entries; they do nothing before that'];
  const config = path.join(path.dirname(file), 'config.toml');
  const read = await readSettings(config).catch((error: unknown) => new Refusal(config, reasonOf(error)));
  if (read instanceof Refusal) {
    notes.push(`gsd-atlas: init codex: could not check ${config} for hooks of its own: ${read.reason}`);
  } else if (read !== null && hasInlineCodexHooks(read.text)) {
    notes.push(`gsd-atlas: init codex: ${config} holds hooks of its own, so Codex applies both those and ${file}`);
  }
  return notes;
}

async function installCodexHooks(
  options: InitOptions,
  env: InitEnvironment,
  plan: Extract<CodexPlan, { readonly kind: 'install' }>,
  files: InitFileResult[],
  stderr: string[],
): Promise<void> {
  const { file, existing, text, changed } = plan;
  const change = 'installed the Atlas hooks';
  if (changed && !options.dryRun) {
    // A file that already holds Atlas's hooks keeps no new copy: the copy of the person's own file is the one to have.
    const refusal = await writeConfig(file, text, existing, env, { backup: !holdsCodexHooks(existing) });
    if (refusal !== null) {
      files.push(fileResult('codex', file, 'refused', change, refusal));
      return;
    }
  }
  files.push(fileResult('codex', file, !changed ? 'unchanged' : existing === null ? 'created' : 'updated', change));
  if (!options.dryRun) stderr.push(...(await codexNotes(file)));
  else if (changed) stderr.push(`gsd-atlas: init codex: ${file} would hold:`, ...text.replace(/\r?\n$/, '').split(/\r?\n/));
}

/** Delete a file init created, if it is still what init read. Returns why it was not deleted, or null. */
async function deleteCreated(file: string, existing: UserFile, env: InitEnvironment): Promise<string | null> {
  try {
    await env.beforeWrite?.(file);
    const read = await readUserFile(file);
    if (!read.ok || read.file.digest !== existing.digest) return CONFIG_CHANGED;
    await rm(file);
    return null;
  } catch (error) {
    return `could not delete the file: ${reasonOf(error)}`;
  }
}

/** Take Atlas's entries out of `hooks.json`. A file Atlas created goes with its last entry. */
async function removeCodexEntries(
  options: InitOptions,
  env: InitEnvironment,
  { file, existing }: Extract<CodexPlan, { readonly kind: 'remove' }>,
  files: InitFileResult[],
): Promise<void> {
  // The copy init made before it first changed the file says that the file was the person's, and which lists were.
  const original = await readFile(`${await realLocation(file)}${BACKUP_SUFFIX}`, 'utf8').catch(() => undefined);
  const rendered = removeCodexHooks(existing, original);
  const change = 'removed the Atlas hooks';
  if (rendered.kind === 'refused') {
    files.push(fileResult('codex', file, 'refused', change, rendered.reason));
    return;
  }
  // A link is the person's doing, so the file behind it is emptied and stays.
  const created = rendered.onlyAtlas && (await lstat(file)).isFile();
  let refusal: string | null = null;
  if (rendered.changed && !options.dryRun) {
    refusal = created ? await deleteCreated(file, existing, env) : await writeConfig(file, rendered.text, existing, env, { backup: false });
  }
  if (refusal !== null) files.push(fileResult('codex', file, 'refused', change, refusal));
  else files.push(fileResult('codex', file, rendered.changed ? 'removed' : 'unchanged', change));
}

/** What Codex gets besides the MCP entry and the skills: its hooks, or with `remove` none. */
async function changeCodex(
  options: InitOptions,
  env: InitEnvironment,
  plan: Extract<CodexPlan, { readonly kind: 'unsupported' | 'install' | 'remove' }>,
): Promise<FilesOutcome> {
  const files: InitFileResult[] = [];
  const stderr: string[] = [];
  try {
    if (plan.kind === 'unsupported') files.push(fileResult('codex', plan.file, 'skipped', 'install the Atlas hooks', 'unsupported_platform'));
    else if (plan.kind === 'install') await installCodexHooks(options, env, plan, files, stderr);
    else await removeCodexEntries(options, env, plan, files);
  } catch (error) {
    files.push(fileResult('codex', plan.file, 'refused', 'change the Atlas hooks', `could not change the hooks: ${reasonOf(error)}`));
  }
  const refused = reportRefused(files);
  return { files, stderr: [...refused.stderr, ...stderr], diagnostics: refused.diagnostics };
}

/**
 * With `--remove`, take out the entry an earlier version wrote to the usual place although the environment names another.
 * Nothing is said when that place holds none.
 */
async function removeEarlierEntry(target: Target, options: InitOptions, env: InitEnvironment): Promise<HostOutcome | null> {
  if (options.remove !== true || path.resolve(target.file(env.home, env.env)) === path.resolve(target.file(env.home))) return null;
  const outcome = await registerWith(target, options, { ...env, env: {} });
  return outcome.result.action === 'removed' || outcome.result.action === 'refused' ? outcome : null;
}

/** What a person should know after init worked on a host it changes only when named. */
function namedHostNotes(target: Target, options: InitOptions, action: InitAction): string[] {
  if (action === 'skipped' || action === 'refused' || action === 'unchanged' || options.dryRun) return [];
  return [`gsd-atlas: init ${target.agent}: restart Xcode to load the change`];
}

/**
 * What a run without `--agent` says about a host it leaves alone: how to ask for it, or with `--remove` that the entry
 * is still there. Null when there is nothing to say. Reads the host's file and writes nothing.
 */
async function leftAloneNote(target: Target, name: string, options: InitOptions, env: InitEnvironment): Promise<string | null> {
  const file = target.file(env.home, env.env);
  const removing = options.remove === true;
  const say = (text: string): string => `gsd-atlas: init: ${text}`;
  const command = `gsd-atlas init --agent ${target.agent}`;
  const offer = removing ? null : say(`${name} was left alone; to register Atlas with it, run \`${command}\``);
  const unchecked = removing ? say(`could not check ${file} for a ${SERVER_NAME} entry; --remove without --agent leaves ${name} alone`) : offer;
  try {
    const detection = await target.detect(env.home, env.env);
    if (detection === 'none') return null;
    if (detection === 'folder') return offer;
    const read = await readUserFile(file);
    if (!read.ok) return unchecked;
    const removal = target.remove(read.file);
    if (removal.kind === 'refused') return unchecked;
    if (!removal.changed) return offer;
    if (removing) {
      return say(`${file} still holds the ${SERVER_NAME} entry, because --remove without --agent leaves ${name} alone; to take it out, run \`${command} --remove\``);
    }
    const rendered = target.render(read.file, env.mcp);
    if (rendered.kind === 'ok' && !rendered.changed) return null;
    return say(`${file} holds a ${SERVER_NAME} entry that a run without --agent does not update; run \`${command}\``);
  } catch {
    return unchecked;
  }
}

export async function runInit(options: InitOptions, env: InitEnvironment): Promise<InitResult> {
  const problem = launchProblem(env);
  if (problem !== null) {
    return {
      envelope: {
        schema: INIT_SCHEMA,
        ok: false,
        data: { dryRun: options.dryRun, hosts: [], files: [] },
        diagnostics: [{ code: 'launch_command_invalid', severity: 'error', message: problem, subject: 'mcp' }],
      },
      exitCode: EXIT_FAILURE,
      stderrLines: [`gsd-atlas: init: ${problem}`],
    };
  }

  const selected = TARGETS.filter((target) => (options.agents === 'all' ? target.onlyWhenNamed === undefined : options.agents.includes(target.agent)));
  const hosts: InitHostResult[] = [];
  const files: InitFileResult[] = [];
  const stderrLines: string[] = [];
  const diagnostics: Diagnostic[] = [];
  for (const target of selected) {
    const plan: ClaudePlan = target.agent === 'claude' ? await planClaude(options, env) : { kind: 'none' };
    const codex: CodexPlan = target.agent === 'codex' ? await planCodex(options, env) : { kind: 'none' };
    const refusal = plan.kind === 'refused' ? plan.refusal : codex.kind === 'refused' ? codex.refusal : null;
    if (refusal !== null) {
      const { file, reason } = refusal;
      hosts.push({ agent: target.agent, file: target.file(env.home, env.env), action: 'skipped', reason: `another_${target.agent}_file_refused` });
      const refused = [fileResult(target.agent, file, 'refused', `change ${target.agent === 'claude' ? 'Claude Code' : 'Codex'}`, reason)];
      const report = reportRefused(refused);
      files.push(...refused);
      stderrLines.push(...report.stderr);
      diagnostics.push(...report.diagnostics);
      // Claude Code comes first among the targets, so nothing has been written when its plan stops the run.
      if (plan.kind === 'refused' && plan.refusal.stopsRun) break;
      continue;
    }
    const outcome = await registerWith(target, options, env);
    hosts.push(outcome.result);
    stderrLines.push(...outcome.stderr);
    if (target.onlyWhenNamed !== undefined) stderrLines.push(...namedHostNotes(target, options, outcome.result.action));
    const earlier = await removeEarlierEntry(target, options, env);
    if (earlier !== null) {
      hosts.push(earlier.result);
      stderrLines.push(...earlier.stderr);
      const { action, reason = 'refused', file } = earlier.result;
      if (action === 'refused') diagnostics.push({ code: 'config_refused', severity: 'error', message: `${target.agent}: ${reason}`, subject: file });
    }
    if (outcome.result.action === 'refused') {
      diagnostics.push({
        code: 'config_refused',
        severity: 'error',
        message: `${target.agent}: ${outcome.result.reason ?? 'refused'}`,
        subject: outcome.result.file,
      });
    } else if (plan.kind === 'install' || plan.kind === 'remove') {
      const claude = await changeClaude(target, options, env, plan);
      files.push(...claude.files);
      stderrLines.push(...claude.stderr);
      diagnostics.push(...claude.diagnostics);
    } else if (target.agent === 'claude') {
      const asked = options.hookPort !== undefined || options.rotateHookToken === true;
      if (plan.kind === 'none' && plan.note !== undefined && (asked || outcome.result.reason !== 'not_detected')) stderrLines.push(plan.note);
    } else {
      if (codex.kind === 'unsupported' || codex.kind === 'install' || codex.kind === 'remove') {
        const hooks = await changeCodex(options, env, codex);
        files.push(...hooks.files);
        stderrLines.push(...hooks.stderr);
        diagnostics.push(...hooks.diagnostics);
      } else if (codex.kind === 'none' && codex.note !== undefined) {
        stderrLines.push(codex.note);
      }
      if (env.skillsSource !== undefined && (options.remove === true || outcome.result.reason !== 'not_detected')) {
        const skills = await changeSkills(target, options, env, env.skillsSource);
        const report = reportRefused(skills);
        files.push(...skills);
        stderrLines.push(...report.stderr);
        diagnostics.push(...report.diagnostics);
      }
    }
  }

  const refused = [...hosts, ...files].some((each) => each.action === 'refused');
  // A Codex folder that only `CODEX_HOME` names is a host found, too.
  if (hosts.length > 0 && files.length === 0 && hosts.every((host) => host.reason === 'not_detected')) {
    stderrLines.push(`gsd-atlas: init: no agent host was found under ${env.home}`);
  }
  if (options.agents === 'all') {
    for (const target of TARGETS) {
      if (target.onlyWhenNamed === undefined) continue;
      const note = await leftAloneNote(target, target.onlyWhenNamed, options, env);
      if (note !== null) stderrLines.push(note);
    }
  }
  const registered = hosts.some((host) => host.action === 'created' || host.action === 'updated' || host.action === 'unchanged');
  if (registered && !refused && !options.dryRun && options.remove !== true) {
    const repo = await repoWithoutIndex(env);
    if (repo !== null) {
      stderrLines.push(`gsd-atlas: to index ${repo}, run \`gsd-atlas build\` inside it`);
    }
  }

  const exitCode = refused ? EXIT_FAILURE : EXIT_OK;
  return {
    envelope: { schema: INIT_SCHEMA, ok: exitCode === EXIT_OK, data: { dryRun: options.dryRun, hosts, files }, diagnostics },
    exitCode,
    stderrLines,
  };
}
