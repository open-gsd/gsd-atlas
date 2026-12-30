/**
 * The whole flow on a fresh clone of the public gsd-core (D-41, plan 05-44), run by hand:
 *
 *     node scripts/gsd-core-flow.ts [--repo <address>] [--keep]
 *
 * It clones the repository into a new folder below the system's temporary folder, confirms the profile there with a
 * made-up id, lets a resident host of a scratch home download Node's own data, and then breaks a rule by every way in:
 * an edit, a Codex patch, a shell command, Stop, a commit through the installed hook and a check against a base. Last it
 * judges every code file of the clone as it is. It prints one line for each step and the findings counted by rule, ends
 * with 1 when a step fails, and removes the folder unless `--keep` is given.
 *
 * Nothing of the clone is run: no install, so no lifecycle script, and no linter of the clone is there to be loaded. The
 * APIs it breaks the rules with are picked from the catalog at run time, so this file names none. What it prints and,
 * with `--keep`, writes to `findings.tsv` comes from downloaded data: none of it belongs in this repository.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { allowAll, createRealRunner } from '../src/command-runner/index.ts';
import { catalogFile, defaultCacheRoot, openCatalog } from '../src/fact-store/index.ts';
import { createGrammarEngine } from '../src/grammar-engine/index.ts';
import type { Verdict } from '../src/guide/index.ts';
import { claudeHookOutputSchema, claudeStopOutputSchema, toCodexEvent, toTellEvent } from '../src/hook-adapters/index.ts';
import type { CheckResult } from '../src/host/check.ts';
import { factsFrom } from '../src/host/rulebook.ts';
import { resolveModules } from '../src/lang/index.ts';
import { PROJECT_PLATFORM, createUseAnalyser, effectiveRange, isCodeFile, judge } from '../src/rulebook/index.ts';
import type { FactsPort, Finding, Judgement, UseAnalyser } from '../src/rulebook/index.ts';
import { openDatabase } from '../src/sqlite/index.ts';
import type { TempGitRepo } from '../src/test-kit/index.ts';
import { CLI_BIN } from './test-helpers/fixture-repo.ts';
import { ruleWorld } from './test-helpers/rule-world.ts';
import type { RuleWorld } from './test-helpers/rule-world.ts';

export const DEFAULT_REPO = 'https://github.com/open-gsd/gsd-core';
const USAGE = 'usage: node scripts/gsd-core-flow.ts [--repo <address>] [--keep]';
const ROOT = path.resolve(import.meta.dirname, '..');
const CODEX_PATCH = path.join(ROOT, 'src', 'hook-adapters', '__fixtures__', 'codex', 'pre-tool-use-apply-patch.json');

export const STEPS = [
  'clone',
  'confirm-profile',
  'facts',
  'pick',
  'experimental-api',
  'api-availability',
  'deprecated-api',
  'codex-patch',
  'shell-write',
  'stop',
  'commit',
  'check-base',
  'judge-clone',
  'unrelated-edit',
  'existing-code',
] as const;

type Step = (typeof STEPS)[number];

/** Without these the later steps have nothing to work on. */
const NEEDED: ReadonlySet<Step> = new Set(['clone', 'confirm-profile', 'facts', 'pick']);

/** The built-in families that judge code, in the order their counts are printed. */
const FAMILIES = ['atlas/api-availability', 'atlas/experimental-api', 'atlas/deprecated-api'] as const;
type FamilyId = (typeof FAMILIES)[number];

export interface FlowResult {
  readonly exitCode: number;
  /** The one folder everything was made below, or null when nothing was made. It is gone unless `--keep` was given. */
  readonly folder: string | null;
}

export interface FlowIo {
  out(line: string): void;
  err(line: string): void;
}

/** What `git clone` may be given: an address of a server, or a folder below the system's temporary folder. */
export function cloneAddress(address: string): string {
  if (/^(?:https?|ssh|git):\/\/|^[\w.-]+@[\w.-]+:(?!:)/.test(address)) return address;
  const refused = new Error("a local repository must be a folder below the system's temporary folder");
  let real: string;
  try {
    real = fs.realpathSync.native(path.resolve(address.startsWith('file://') ? fileURLToPath(address) : address));
  } catch {
    throw refused;
  }
  const below = path.relative(fs.realpathSync.native(os.tmpdir()), real);
  if (below === '' || below === '..' || below.startsWith(`..${path.sep}`) || path.isAbsolute(below)) throw refused;
  return real;
}

function argumentsOf(argv: readonly string[]): { readonly repo: string; readonly keep: boolean } | null {
  let repo = DEFAULT_REPO;
  let keep = false;
  for (let at = 0; at < argv.length; at += 1) {
    const value = argv[at + 1];
    if (argv[at] === '--keep') keep = true;
    else if (argv[at] === '--repo' && value !== undefined) {
      repo = value;
      at += 1;
    } else return null;
  }
  return { repo, keep };
}

const oneLine = (error: unknown): string => (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').slice(0, 600);

/** A clone over a slow line, and a check of every file at once, take longer than the runner allows a command. */
const LONG_TIMEOUT_MS = 600_000;

const runner = createRealRunner({ decide: allowAll });

/** The clone as the test world takes a repository. The home, the configuration of git and the clone are below `base`. */
async function clone(base: string, address: string): Promise<TempGitRepo> {
  const home = path.join(base, 'home');
  fs.mkdirSync(home);
  const config = path.join(base, 'gitconfig');
  fs.writeFileSync(config, '');
  const dir = path.join(base, 'clone');
  // No configuration and no credential of the person: the clone is of a public repository.
  const envOverlay: Readonly<Record<string, string>> = {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: home,
    XDG_CACHE_HOME: path.join(home, '.cache'),
    GIT_CONFIG_GLOBAL: config,
    GIT_CONFIG_SYSTEM: config,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_ALLOW_PROTOCOL: 'http:https:ssh:git:file',
    GIT_AUTHOR_NAME: 'Atlas Flow',
    GIT_AUTHOR_EMAIL: 'atlas@example.invalid',
    GIT_COMMITTER_NAME: 'Atlas Flow',
    GIT_COMMITTER_EMAIL: 'atlas@example.invalid',
  };
  const run = async (cwd: string, args: readonly string[], input?: string | Uint8Array): Promise<string> => {
    const result = await runner.run({
      executable: 'git',
      args: [...args],
      cwd,
      env: envOverlay,
      ...(args[0] === 'clone' ? { timeoutMs: LONG_TIMEOUT_MS } : {}),
      ...(input === undefined ? {} : { stdin: input }),
    });
    assert.ok(result.ok, `git ${args[0] ?? ''} failed: ${Buffer.from(result.stderr).toString('utf8').trim()}`);
    return Buffer.from(result.stdout).toString('utf8');
  };
  await run(base, ['clone', '--quiet', '--no-hardlinks', '--', address, dir]);
  const git = (args: readonly string[], input?: string | Uint8Array): Promise<string> => run(dir, args, input);
  for (const [key, value] of [['core.autocrlf', 'false'], ['maintenance.auto', 'false'], ['gc.auto', '0']] as const) {
    await git(['config', key, value]);
  }
  const at = (rel: string): string => path.join(dir, ...rel.split('/'));
  return {
    dir,
    envOverlay,
    git,
    write(rel, content) {
      fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
      fs.writeFileSync(at(rel), content);
    },
    remove: (rel) => fs.rmSync(at(rel), { recursive: true, force: true }),
    async commitAll(message) {
      await git(['add', '-A']);
      await git(['commit', '--quiet', '--no-verify', '-m', message]);
    },
    async setConfig(key, value) {
      await git(['config', key, value]);
    },
    // The script removes the whole folder.
    cleanup: () => {},
  };
}

const codeFilesOf = async (repo: TempGitRepo): Promise<readonly string[]> => (await repo.git(['ls-files', '-z'])).split('\0').filter(isCodeFile);

/** The range the profile of the clone promises: what its package declares. */
function enginesOf(repo: TempGitRepo): string | null {
  const declared = (JSON.parse(fs.readFileSync(path.join(repo.dir, 'package.json'), 'utf8')) as { engines?: { node?: unknown } }).engines?.node;
  return effectiveRange({ declared: typeof declared === 'string' ? declared : null, floor: null });
}

/** A use of `key` in a module of its own, or null when its name can not be written as one. */
function useOf(key: string): string | null {
  const found = /^(node:[\w/]+|global)(?:#([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*))?$/.exec(key);
  if (found === null) return null;
  const [, from, member] = found as unknown as [string, string, string | undefined];
  if (member === undefined) return from === 'global' ? null : `import * as api from '${from}';\nexport const run = () => api;\n`;
  const load = from === 'global' ? '' : `import { ${member.split('.')[0] as string} } from '${from}';\n`;
  return `${load}export const run = () => ${member}();\n`;
}

/** One change that a family blocks, and the approved way to the same end. */
interface BrokenWay {
  readonly rule: FamilyId;
  readonly broken: string;
  readonly approved: string;
  /** The words of the approved way, which the agent is told. */
  readonly way: string;
}

interface Judging {
  readonly facts: FactsPort;
  readonly analyser: UseAnalyser;
  readonly engines: string | null;
}

/** What the built-in rules say of `content` as a new file. */
const asNew = (content: string, { facts, analyser, engines }: Judging): Promise<Judgement> =>
  judge(
    { lane: 'fast', enforcing: true, changes: [{ path: 'candidate.mjs', before: null, after: content }], platform: PROJECT_PLATFORM, engines },
    { facts, analyser },
  );

const clean = async (content: string | null, judging: Judging): Promise<boolean> => {
  if (content === null) return false;
  const { breaks, advice } = await asNew(content, judging);
  return breaks.length === 0 && advice.length === 0;
};

/** The one break of `content`, when `rule` is all that is said of it. */
async function onlyBreak(content: string, rule: FamilyId, judging: Judging): Promise<Finding | undefined> {
  const { breaks, advice } = await asNew(content, judging);
  return breaks.length === 1 && advice.length === 0 && breaks[0]?.rule.id === rule ? breaks[0] : undefined;
}

/** The first function of the catalog, in the order of its key, that serves `rule` and has an approved way that passes. */
async function pickFor(rule: FamilyId, keys: readonly string[], judging: Judging): Promise<BrokenWay> {
  for (const key of keys) {
    const api = judging.facts.api(key);
    if (api === null) continue;
    const level = api.stability === null ? null : Math.floor(Number(api.stability));
    // A level that is its module's page's is said of the module, which is not the pick this is about.
    if (rule === 'atlas/experimental-api' && (level !== 1 || api.stability_from === 'page')) continue;
    if (rule === 'atlas/deprecated-api' && (level !== 0 || api.replacement === null)) continue;
    if (rule === 'atlas/api-availability' && level !== null && level !== 2) continue;
    const broken = useOf(key);
    const found = broken === null ? undefined : await onlyBreak(broken, rule, judging);
    if (broken === null || found === undefined) continue;
    const approved = await approvedFor(key, found, keys, judging);
    if (approved !== null) return { rule, broken, approved, way: found.approved_way.text };
  }
  throw new Error(`the catalog names no function that breaks ${rule} alone and has an approved way that passes`);
}

/** Code that does it the approved way: the example of the finding, the replacement it names, or a function beside it. */
async function approvedFor(key: string, found: Finding, keys: readonly string[], judging: Judging): Promise<string | null> {
  const { text, example } = found.approved_way;
  if (example !== undefined) return (await clean(`${example}\n`, judging)) ? `${example}\n` : null;
  const named = /^Use (\S+) instead\.$/.exec(text)?.[1];
  if (named !== undefined) {
    const replaced = useOf(named);
    return (await clean(replaced, judging)) ? replaced : null;
  }
  if (found.rule.id !== 'atlas/experimental-api') return null;
  const beside = `${key.slice(0, key.indexOf('#'))}#`;
  for (const other of [...keys.filter((each) => each.startsWith(beside)), ...keys]) {
    const content = useOf(other);
    if (await clean(content, judging)) return content;
  }
  return null;
}

/** The functions the catalog knows of Node, by key. The store has no list of them, so it is read beside the host. */
async function functionKeys(file: string): Promise<readonly string[]> {
  const db = await openDatabase(file, { readOnly: true, timeoutMs: 10_000 });
  try {
    const rows = db
      .prepare(
        `SELECT DISTINCT s.key AS key FROM sdk_symbols s JOIN sdks d ON d.id = s.sdk
          WHERE d.platform = 'node' AND s.kind = 'method' ORDER BY s.key`,
      )
      .all();
    return rows.map((row) => String(row['key']));
  } finally {
    db.close();
  }
}

/** What every code file of the clone holds, judged as if each were new. */
interface AsItIs {
  readonly files: readonly string[];
  readonly findings: readonly (Finding & { readonly as: 'break' | 'advice' | 'unread_guard' })[];
  readonly unchecked: Judgement['unchecked'];
  /** The files that were not read in full. */
  readonly unread: number;
}

async function judgeClone(repo: TempGitRepo, { facts, analyser, engines }: Judging): Promise<AsItIs> {
  const files: string[] = [];
  const changes = [];
  for (const file of await codeFilesOf(repo)) {
    const full = path.join(repo.dir, file);
    if (!fs.lstatSync(full).isFile()) continue;
    files.push(file);
    changes.push({ path: file, before: null, after: fs.readFileSync(full, 'utf8') });
  }
  const unread = new Set<string>();
  const reading: Pick<UseAnalyser, 'analyse'> = {
    async analyse(input) {
      const answer = await analyser.analyse(input);
      if ('unchecked' in answer) unread.add(input.path);
      return answer;
    },
  };
  const judged = await judge({ lane: 'fast', enforcing: true, changes, platform: PROJECT_PLATFORM, engines }, { facts, analyser: reading });
  // A new use of a missing API blocks unless a test Atlas can not read may be about it: that is the one advice it gives
  // on a file that was read.
  const guarded = (each: Finding): boolean => each.rule.id === 'atlas/api-availability' && !unread.has(each.path);
  return {
    files,
    findings: [
      ...judged.breaks.map((each) => ({ ...each, as: 'break' as const })),
      ...judged.advice.map((each) => ({ ...each, as: guarded(each) ? ('unread_guard' as const) : ('advice' as const) })),
    ],
    unchecked: judged.unchecked,
    unread: unread.size,
  };
}

function report(found: AsItIs, io: FlowIo): void {
  io.out(`code files judged as if each were new: ${String(found.files.length)}, not read in full: ${String(found.unread)}`);
  for (const rule of FAMILIES) {
    const of = found.findings.filter((each) => each.rule.id === rule);
    const breaks = of.filter((each) => each.as === 'break').length;
    io.out(`findings ${rule}: breaks ${String(breaks)}, advice ${String(of.length - breaks)}`);
  }
  io.out(`unread guards: ${String(found.findings.filter((each) => each.as === 'unread_guard').length)}`);
  for (const { rule_id, reason } of found.unchecked) io.out(`unchecked ${rule_id}: ${reason}`);
}

let calls = 0;
const nextCall = (): string => `toolu_flow_${String((calls += 1))}`;

/** What Claude Code is told of a `Write`, and what the host decided of it. */
async function writes(world: RuleWorld, session: string, file: string, content: string): Promise<{ readonly denied: boolean; readonly text: string; readonly verdict: Verdict }> {
  const payload = {
    session_id: session,
    cwd: world.repo.dir,
    permission_mode: 'default',
    hook_event_name: 'PreToolUse',
    tool_name: 'Write',
    tool_input: { file_path: path.join(world.repo.dir, file), content },
    tool_use_id: nextCall(),
  };
  const reply = await world.hook('pre-tool-use', payload);
  const event = toTellEvent('PreToolUse', payload);
  assert.ok(event !== undefined, 'a Write is an event');
  const verdict = world.kept(event);
  assert.ok(verdict !== undefined, 'the host decided the write');
  if (reply === '') return { denied: false, text: '', verdict };
  const output = claudeHookOutputSchema.parse(JSON.parse(reply)).hookSpecificOutput as {
    permissionDecision?: string;
    permissionDecisionReason?: string;
    additionalContext?: string;
  };
  return { denied: output.permissionDecision === 'deny', text: output.permissionDecisionReason ?? output.additionalContext ?? '', verdict };
}

/** A new file of the flow. Nothing of the clone has its name. */
const added = (name: string): string => `atlas-flow/${name}.mjs`;

async function blockedThenAllowed(world: RuleWorld, pick: BrokenWay): Promise<void> {
  const session = `session-${pick.rule.slice('atlas/'.length)}`;
  const file = added(pick.rule.slice('atlas/'.length));
  const broken = await writes(world, session, file, pick.broken);
  assert.ok(broken.denied, `the edit was not denied: ${broken.verdict.kind}`);
  assert.ok(broken.text.includes(pick.rule) && broken.text.includes(pick.way), `the deny names ${pick.rule} and the approved way`);
  const mended = await writes(world, session, file, pick.approved);
  assert.ok(!mended.denied && mended.verdict.kind === 'proceed', `the approved way did not pass: ${mended.text}`);
}

async function codexPatch(world: RuleWorld, pick: BrokenWay): Promise<void> {
  const fixture = JSON.parse(fs.readFileSync(CODEX_PATCH, 'utf8').replaceAll('/work/demo', world.repo.dir)) as object;
  const lines = pick.broken.trimEnd().split('\n').map((line) => `+${line}`);
  const patch = ['*** Begin Patch', `*** Add File: ${added('patched')}`, ...lines, '*** End Patch'].join('\n');
  const payload = { ...fixture, session_id: 'session-codex', tool_input: { command: patch }, tool_use_id: nextCall() };
  const event = toCodexEvent('PreToolUse', payload);
  assert.ok(event !== undefined, 'the patch is an event');
  // The command has a time limit of its own, and lets the patch go ahead when a busy machine runs into it.
  let reply = await world.codex('pre-tool-use', payload);
  for (let attempt = 0; attempt < 10 && world.kept(event) === undefined; attempt += 1) reply = await world.codex('pre-tool-use', payload);
  assert.ok(reply.includes('"deny"') && reply.includes(pick.rule), 'the Codex patch was denied');
}

async function shellWrite(world: RuleWorld, pick: BrokenWay): Promise<void> {
  const call = {
    session_id: 'session-shell',
    cwd: world.repo.dir,
    permission_mode: 'default',
    tool_name: 'Bash',
    tool_input: { command: 'node make.js', description: 'Write a file' },
    tool_use_id: nextCall(),
  };
  const starting = { ...call, hook_event_name: 'PreToolUse' };
  await world.hook('pre-tool-use', starting);
  // The flow writes the file as the command would, so the look before the command has to have ended.
  await world.looked(toTellEvent('PreToolUse', starting));
  world.repo.write(added('shelled'), pick.broken);
  const reply = await world.hook('post-tool-use', { ...call, hook_event_name: 'PostToolUse', tool_response: { stdout: '', stderr: '', interrupted: false } });
  assert.ok(reply.includes(pick.rule), 'the agent is told of the break right after the command');
}

async function stops(world: RuleWorld, pick: BrokenWay): Promise<void> {
  const at = async () => {
    const reply = await world.hook('stop', {
      session_id: 'session-shell',
      cwd: world.repo.dir,
      permission_mode: 'default',
      hook_event_name: 'Stop',
      stop_hook_active: false,
      last_assistant_message: 'Done.',
    });
    return (reply === '' ? {} : claudeStopOutputSchema.parse(JSON.parse(reply))) as { readonly decision?: string; readonly reason?: string };
  };
  const first = await at();
  assert.ok(first.decision === 'block' && String(first.reason).includes(pick.rule), 'Stop holds the session with the break');
  assert.equal((await at()).decision, undefined, 'the next Stop lets the session end');
}

/** Stage a new file that breaks the rule, run `work`, and leave the clone as it was, whatever `work` committed. */
async function staged(world: RuleWorld, pick: BrokenWay, work: (head: string) => Promise<void>): Promise<void> {
  const file = added('committed');
  const head = (await world.repo.git(['rev-parse', 'HEAD'])).trim();
  try {
    world.repo.write(file, pick.broken);
    await world.repo.git(['add', '--', file]);
    await work(head);
  } finally {
    await world.repo.git(['reset', '--quiet', '--soft', head]);
    await world.repo.git(['reset', '--quiet', '--', file]);
    world.repo.remove(file);
  }
}

async function commits(world: RuleWorld, pick: BrokenWay): Promise<void> {
  const installed = await world.cli(['git-hook', 'install']);
  assert.equal(installed.exit, 0, installed.stderr);
  assert.ok(fs.existsSync(path.join(world.repo.dir, '.git', 'hooks', 'pre-commit')), `no hook was installed: ${installed.stdout}`);
  await staged(world, pick, async () => {
    const made = await world.start('git', ['commit', '--quiet', '-m', 'a change']);
    assert.notEqual(made.exit, 0, `the commit went ahead: ${made.stderr}`);
    assert.ok((made.stdout + made.stderr).includes(pick.rule), `the hook did not name the rule: ${made.stderr}`);
  });
}

async function checksAgainstBase(world: RuleWorld, pick: BrokenWay): Promise<void> {
  await staged(world, pick, async (head) => {
    await world.repo.git(['commit', '--quiet', '--no-verify', '-m', 'a change']);
    const ran = await world.cli(['check', '--base', head, '--json']);
    assert.equal(ran.exit, 4, `check --base ended with ${String(ran.exit)}: ${ran.stderr}`);
    assert.ok(ran.stdout.includes(pick.rule), 'check --base names the rule');
  });
}

/** A line that is about nothing, at the end of a file. */
const UNRELATED = '\n// a line the flow added\n';

async function editsExisting(world: RuleWorld, found: AsItIs): Promise<void> {
  // A file that already holds what new code could not add says the most.
  const file = found.findings.find((each) => each.as === 'break')?.path ?? found.files[0];
  assert.ok(file !== undefined, 'the clone has a code file');
  const content = fs.readFileSync(path.join(world.repo.dir, file), 'utf8') + UNRELATED;
  const edited = await writes(world, 'session-unrelated', file, content);
  assert.ok(!edited.denied, `an unrelated line of an existing file was denied: ${edited.text}`);
}

/** Every code file touched at once: what was there is counted as older, and nothing of it is a break. */
async function checksExisting(world: RuleWorld, found: AsItIs): Promise<string> {
  const originals = new Map(found.files.map((file) => [file, fs.readFileSync(path.join(world.repo.dir, file))]));
  try {
    for (const [file, bytes] of originals) world.repo.write(file, Buffer.concat([bytes, Buffer.from(UNRELATED)]));
    const began = performance.now();
    const args = [CLI_BIN, 'check', '--older', '--json'];
    const ran = await runner.run({ executable: process.execPath, args, cwd: world.repo.dir, env: world.env, timeoutMs: LONG_TIMEOUT_MS });
    const seconds = Math.round((performance.now() - began) / 1000);
    assert.equal(ran.exitCode, 0, `check of the touched files ended with ${String(ran.exitCode)} after ${String(seconds)} s: ${Buffer.from(ran.stderr).toString('utf8')}`);
    const { verdict, older } = (JSON.parse(Buffer.from(ran.stdout).toString('utf8')) as { data: CheckResult }).data;
    assert.equal(verdict.kind, 'proceed', 'nothing that was there is a break');
    assert.equal(older.count, found.findings.filter((each) => each.as === 'break').length, 'every one of them is counted as older');
    return `${String(originals.size)} files touched, older breaks ${String(older.count)}, ${String(seconds)} s`;
  } finally {
    for (const [file, bytes] of originals) world.repo.write(file, bytes);
  }
}

export async function runFlow(argv: readonly string[], io: FlowIo, options: { readonly facts: 'download' | 'synthetic' }): Promise<FlowResult> {
  const args = argumentsOf(argv);
  if (args === null) {
    io.err(USAGE);
    return { exitCode: 1, folder: null };
  }
  let address: string;
  try {
    address = cloneAddress(args.repo);
  } catch (error) {
    io.err(oneLine(error));
    return { exitCode: 1, folder: null };
  }

  const folder = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-flow-')));
  const cleanups: (() => Promise<void> | void)[] = [];
  let failed = false;
  let skipping = false;
  const step = async (name: Step, run: () => Promise<string | void>): Promise<void> => {
    if (skipping) {
      io.out(`step ${name}: skipped`);
      return;
    }
    try {
      const note = await run();
      io.out(`step ${name}: passed${typeof note === 'string' ? ` (${note})` : ''}`);
    } catch (error) {
      failed = true;
      skipping = NEEDED.has(name);
      io.out(`step ${name}: failed: ${oneLine(error)}`);
    }
  };

  /** What a step made for the later ones. A step is skipped when the one that makes it failed. */
  const made: { repo?: TempGitRepo; world?: RuleWorld; judging?: Judging; keys?: readonly string[]; picks?: ReadonlyMap<FamilyId, BrokenWay>; found?: AsItIs } = {};
  const need = <K extends keyof typeof made>(key: K): NonNullable<(typeof made)[K]> => {
    const value = made[key];
    assert.ok(value !== undefined, 'an earlier step did not get that far');
    return value as NonNullable<(typeof made)[K]>;
  };
  const picked = (rule: FamilyId): BrokenWay => need('picks').get(rule) as BrokenWay;
  /** The pick the other ways in are tried with. */
  const first = (): BrokenWay => picked('atlas/experimental-api');

  try {
    await step('clone', async () => {
      made.repo = await clone(folder, address);
      return `${String((await codeFilesOf(made.repo)).length)} code files`;
    });
    await step('confirm-profile', async () => {
      const scratch = path.join(folder, 'world');
      fs.mkdirSync(scratch);
      made.world = await ruleWorld(
        { after: (run) => void cleanups.push(run) },
        { at: { repo: need('repo'), scratch }, facts: options.facts === 'download' ? 'download' : true },
      );
      return `engines ${enginesOf(made.world.repo) ?? 'not declared'}`;
    });
    await step('facts', async () => {
      if (options.facts === 'synthetic') return 'synthetic';
      // This waits for the build the confirmation started, and builds what it did not.
      const ran = await need('world').command(['rules', 'refresh', '--json'], []);
      assert.equal(ran.exit, 0, ran.stdout + ran.stderr);
      const { built, kept, failed: not, off } = (JSON.parse(ran.stdout) as { data: { built: unknown[]; kept: unknown[]; failed: unknown[]; off?: unknown } }).data;
      assert.ok(off === undefined && not.length === 0, `Node's data was not all read: ${ran.stdout}`);
      return `from nodejs.org, sources built ${String(built.length)}, kept ${String(kept.length)}`;
    });
    await step('pick', async () => {
      const world = need('world');
      const file = catalogFile(defaultCacheRoot(world.env, world.env['HOME'] as string));
      const catalog = await openCatalog({ file });
      cleanups.push(() => catalog.close());
      const none = path.join(folder, 'no-repository');
      const { modules } = resolveModules({ repoRoot: none, userDir: none, builtinDir: path.join(ROOT, 'modules'), npmRoots: [] });
      const analyser = createUseAnalyser({ engine: createGrammarEngine(), moduleDirs: modules.filter((each) => each.source === 'builtin').map((each) => each.dir) });
      cleanups.push(() => analyser.dispose());
      const engines = enginesOf(world.repo);
      const judging = { facts: factsFrom(catalog, engines), analyser, engines };
      const keys = await functionKeys(file);
      const picks = new Map<FamilyId, BrokenWay>();
      for (const rule of FAMILIES) picks.set(rule, await pickFor(rule, keys, judging));
      Object.assign(made, { judging, keys, picks });
      // The host judges nothing of an edit until its grammars and facts are loaded, so ask until it does.
      const warm = picks.get('atlas/experimental-api') as BrokenWay;
      let denied = false;
      for (let attempt = 0; attempt < 600 && !denied; attempt += 1) {
        if (attempt > 0) await delay(100);
        denied = (await writes(world, 'session-warm-up', added('warm-up'), warm.broken)).denied;
      }
      assert.ok(denied, 'the host was never ready to judge an edit');
      return `from ${String(keys.length)} functions of the catalog`;
    });
    for (const rule of FAMILIES) {
      const name = rule.slice('atlas/'.length) as 'api-availability' | 'experimental-api' | 'deprecated-api';
      await step(name, () => blockedThenAllowed(need('world'), picked(rule)));
    }
    await step('codex-patch', () => codexPatch(need('world'), first()));
    await step('shell-write', () => shellWrite(need('world'), first()));
    await step('stop', async () => {
      try {
        await stops(need('world'), first());
      } finally {
        made.world?.repo.remove('atlas-flow');
      }
    });
    await step('commit', () => commits(need('world'), first()));
    await step('check-base', () => checksAgainstBase(need('world'), first()));
    await step('judge-clone', async () => {
      made.found = await judgeClone(need('world').repo, need('judging'));
      report(made.found, io);
      const lines = made.found.findings.map(({ as, rule, key, path: file }) => `${as}\t${rule.id}\t${key}\t${file}\n`);
      fs.writeFileSync(path.join(folder, 'findings.tsv'), lines.join(''));
    });
    await step('unrelated-edit', () => editsExisting(need('world'), need('found')));
    await step('existing-code', () => checksExisting(need('world'), need('found')));
  } finally {
    // The host is stopped before its folders go.
    for (const run of cleanups.reverse()) {
      try {
        await run();
      } catch (error) {
        failed = true;
        io.err(`cleanup failed: ${oneLine(error)}`);
      }
    }
    if (args.keep) io.out(`kept: ${folder}`);
    else fs.rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  }
  return { exitCode: failed ? 1 : 0, folder };
}

if (import.meta.main) {
  const io = { out: (line: string) => void process.stdout.write(`${line}\n`), err: (line: string) => void process.stderr.write(`${line}\n`) };
  process.exitCode = (await runFlow(process.argv.slice(2), io, { facts: 'download' })).exitCode;
}
