/**
 * One event, one verdict, whatever brought it (GUIDE-11; ADR 31 decision 7, Proposed): a Claude Code hook call, the
 * atlas_tell MCP tool and `gsd-atlas tell` reach one Guide in one resident host, and nothing makes a surface stricter or
 * softer than another. One host serves a repository with no confirmed profile and one with a confirmed profile.
 *
 * The three events of a comparison carry three ids, each derived for its own surface, so every verdict is decided on its
 * own and none is a replay of another.
 *
 * The rule cases (D-40, D-50, D-51; plan 05-42) add the other ways a change reaches Atlas: a Codex patch, `ask check`,
 * a real commit through the installed hook and a check against a base. The four that tell about an edit judge the same
 * added use in sessions of their own; the three that check a diff give the same whole result.
 *
 * `KINDS` holds one break of each kind (plan 05-57). Every kind goes through those seven ways, and through what follows a
 * shell command: the look after it, Stop and the hand-over to a person. The Node API data, the rules, the ESLint stand-in
 * and every source line are invented.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { TestContext } from 'node:test';
import { z } from 'zod';

import { FLAGS, COMMANDS } from '../src/cli/tool-commands.ts';
import { askRequestSchema, eventId, tellEventSchema } from '../src/guide/index.ts';
import type { TellEvent, Verdict } from '../src/guide/index.ts';
import { claudeHookOutputSchema, claudeStopOutputSchema, toCodexEvent, toPreToolUseResponse, toTellEvent } from '../src/hook-adapters/index.ts';
import { USER_CONFIG_SCHEMA } from '../src/host/config.ts';
import type { CheckResult } from '../src/host/check.ts';
import type { Envelope } from './test-helpers/mcp-client.ts';
import type { McpClient } from './test-helpers/mcp-client.ts';
import { PACKAGE, approvedRule, ruleWorld } from './test-helpers/rule-world.ts';
import type { RuleWorld } from './test-helpers/rule-world.ts';
import { untilSettled } from './test-helpers/settle.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const HOOK_FIXTURES = path.join(ROOT, 'src', 'hook-adapters', '__fixtures__', 'claude-code');
const CODEX_FIXTURES = path.join(ROOT, 'src', 'hook-adapters', '__fixtures__', 'codex');
const PROFILE_FIXTURE = path.join(ROOT, 'src', 'project-model', '__fixtures__', 'profile', 'core-like');
const PRE_TOOL_USE = ['edit', 'multiedit', 'subagent', 'unknown-tool', 'write'].map((name) => `pre-tool-use-${name}.json`);
const SOURCE = { 'src/greet.ts': "export const greeting = 'hi';\n" };
const SETTLE = { attempts: 40, delayMs: 250 } as const;

interface World {
  readonly unconfirmed: string;
  readonly confirmed: string;
  readonly server: McpClient;
  /** The verdict `gsd-atlas tell --event -` prints for `event`. */
  cliTell(event: TellEvent): Promise<Verdict>;
  /** Post a hook payload to the resident host's hook route; returns the reply body. */
  post(payload: unknown): Promise<string>;
  /** The verdict the host's ledger holds for an event, if it decided one. */
  kept(event: TellEvent): Verdict | undefined;
}

/** Two repositories, one of them with a confirmed environment profile, and one resident host that serves both. */
async function makeWorld(t: TestContext): Promise<World> {
  const profileFiles = Object.fromEntries(
    ['package.json', 'tsconfig.json', 'tsconfig.build.json', '.nvmrc'].map((name) => [name, fs.readFileSync(path.join(PROFILE_FIXTURE, name), 'utf8')]),
  );
  const made = await ruleWorld(t, { profile: { files: SOURCE, confirm: false }, facts: false });
  // A person confirms the second repository's profile.
  const confirmed = await made.addRepo({ ...SOURCE, ...profileFiles }, true);
  // Both repositories are indexed and at rest before any event is told.
  const agent = await made.agent();
  for (const repo of [made.repo, confirmed]) {
    await untilSettled(
      () => agent.callTool('atlas_status', { repo: repo.dir }),
      (call) => (call.envelope.data as { indexer?: { reconciling?: boolean } } | null)?.indexer?.reconciling === false,
      SETTLE,
    );
  }

  return {
    unconfirmed: made.repo.dir,
    confirmed: confirmed.dir,
    server: agent,
    cliTell: (event) => cliTell(made, event),
    post: (payload) => made.hook('pre-tool-use', payload),
    kept: (event) => made.kept(event),
  };
}

const cliTell = (world: RuleWorld, event: TellEvent): Promise<Verdict> => world.data<Verdict>(['tell', '--event', '-'], JSON.stringify(event));

async function mcpTell(server: McpClient, event: TellEvent): Promise<Verdict> {
  const call = await server.callTool('atlas_tell', event as unknown as Record<string, unknown>);
  assert.notEqual(call.result.isError, true, call.result.content[0]?.text);
  return call.envelope.data as Verdict;
}

describe('verdict parity across the three surfaces', () => {
  it('same event, same verdict on hook, MCP and CLI', async (t) => {
    const world = await makeWorld(t);
    let compared = 0;
    for (const [status, repo] of [
      ['unconfirmed', world.unconfirmed],
      ['confirmed', world.confirmed],
    ] as const) {
      for (const fixture of PRE_TOOL_USE) {
        // A session of its own per repository, so no id of one repository is an id of the other.
        const payload = JSON.parse(
          fs.readFileSync(path.join(HOOK_FIXTURES, fixture), 'utf8').replaceAll('/work/demo', repo).replaceAll('session-demo-1', `session-${status}`),
        ) as { session_id: string; agent_id?: string; tool_use_id: string };
        const told = toTellEvent('PreToolUse', payload);
        if (told === undefined) {
          assert.equal(await world.post(payload), '', `${fixture}: another tool is not Atlas's business`);
          continue;
        }
        const under = (surface: 'mcp' | 'cli'): TellEvent => ({
          ...told,
          id: eventId({
            surface,
            sessionId: payload.session_id,
            ...(payload.agent_id === undefined ? {} : { agentId: payload.agent_id }),
            eventName: 'PreToolUse',
            toolUseId: payload.tool_use_id,
          }),
          session: { ...told.session, surface },
        });
        const asMcp = under('mcp');
        const asCli = under('cli');
        assert.equal(new Set([told.id, asMcp.id, asCli.id]).size, 3, `${fixture}: three ids`);
        for (const event of [told, asMcp, asCli]) assert.equal(world.kept(event), undefined, `${fixture}: nothing is decided yet`);

        const body = await world.post(payload);
        const byHook = world.kept(told);
        assert.ok(byHook !== undefined, `${fixture}: the hook call was decided`);
        assert.equal(body, toPreToolUseResponse(byHook), `${fixture}: the hook's reply is that verdict`);
        assert.deepEqual(await mcpTell(world.server, told), byHook, `${fixture}: atlas_tell replays the hook's verdict`);
        assert.deepEqual(await world.cliTell(told), byHook, `${fixture}: gsd-atlas tell replays the hook's verdict`);

        const byMcp = await mcpTell(world.server, asMcp);
        const byCli = await world.cliTell(asCli);
        assert.deepEqual(byMcp, byHook, `${fixture} (${status}): MCP and the hook differ`);
        assert.deepEqual(byCli, byHook, `${fixture} (${status}): the CLI and the hook differ`);
        assert.deepEqual(byHook.profile, { status, advising_only: status !== 'confirmed' }, `${fixture}: ${status}`);
        compared += 1;
      }
    }
    assert.equal(compared, 2 * (PRE_TOOL_USE.length - 1));
  });
});

// ---------------------------------------------------------------------------------------------
// The rule cases: one added use through seven surfaces (D-40), and the three checks of a diff (D-50, D-51).

/** A use a file of the main repository holds from its first commit on. */
const OLD = "import { frobnicate } from 'node:widgets';\nexport const held = frobnicate();\n";
const CONFIG = 'export default [{ rules: {} }];\n';
const LOGGER = approvedRule('Use the team logger', '{ kind: banned_import, specifier: invented-logger }');
/** Nobody approved it, so it only advises. */
const NOTES = '---\ntype: Governed Rule\ntitle: Keep notes elsewhere\nx-atlas-check: { kind: banned_import, specifier: invented-notes }\n---\n';
const NO_EVAL = approvedRule('No eval', '{ kind: required_lint_rule, linter_rule: no-eval }');
const CLOCK = approvedRule('Use the team clock', '{ kind: banned_import, specifier: invented-clock }');
/** One use of what the linter rule forbids, beside one import that is only advised against. */
const EVALS = "import notes from 'invented-notes';\nexport const run = (text) => eval(notes(text));\n";

/** Just enough of ESLint for the worker: `no-eval` on every line that calls `eval`. Each load of it leaves a line. */
const standIn = (log: string): string => `
const fs = require('node:fs');
const path = require('node:path');
fs.appendFileSync(${JSON.stringify(log)}, 'loaded\\n');
class ESLint {
  constructor(options) { this.cwd = options.cwd; }
  async findConfigFile(file) {
    for (let dir = path.dirname(file); dir.startsWith(this.cwd); dir = path.dirname(dir)) {
      const found = path.join(dir, 'eslint.config.js');
      if (fs.existsSync(found)) return found;
    }
    return undefined;
  }
  async calculateConfigForFile() { return { rules: {} }; }
  async lintText(code) {
    return [{ messages: code.split('\\n').flatMap((text, at) => (text.includes('eval(') ? [{ ruleId: 'no-eval', line: at + 1 }] : [])) }];
  }
}
module.exports = { ESLint };
`;

/** What one change does to one file: `before` is what the last commit holds, null for a new file. */
interface Change {
  readonly name: string;
  readonly file: string;
  readonly before: string | null;
  readonly after: string;
}

const added = (name: string, after: string): Change => ({ name, file: `src/${name}.js`, before: null, after });

/** For each kind of break that a way in could lose: its rule, the key it names and a new file that has it. */
const KINDS: readonly (readonly [rule: string, key: string, change: Change])[] = [
  ['atlas/experimental-api', 'node:widgets#frobnicate', added('experimental', "import { frobnicate } from 'node:widgets';\nfrobnicate();\n")],
  ['atlas/experimental-api', 'global#import.meta.dial', added('meta', "import 'node:fs';\nexport const turned = import.meta.dial;\n")],
  ['atlas/api-availability', 'node:widgets#newer', added('above-floor', "import { newer } from 'node:widgets';\nnewer();\n")],
  ['atlas/api-availability', 'node:widgets#unwind', added('removed', "import { unwind } from 'node:widgets';\nunwind();\n")],
  ['atlas/deprecated-api', 'node:widgets#spinOld', added('deprecated', "import { spinOld } from 'node:widgets';\nspinOld();\n")],
  ['atlas/deprecated-api', 'node:widgets#Spool.new', added('constructor', "import { Spool } from 'node:widgets';\nexport const spool = new Spool();\n")],
  ['atlas/deprecated-api', 'node:widgets#spinOld', added('below', "import * as widgets from 'node:widgets';\nwidgets.spinOld.fast();\n")],
  ['repo/logger', 'invented-logger', added('banned', "import log from 'invented-logger';\nlog();\n")],
  ['shared/clock', 'invented-clock', added('shared', "import now from 'invented-clock';\nnow();\n")],
];

let calls = 0;
const nextCall = (): string => `toolu_demo_parity_${String((calls += 1))}`;

/** The patch that leaves `change`: a new file, or lines added at the end of one. */
function patchOf({ file, before, after }: Change): string {
  const lines = (text: string): string[] => text.trimEnd().split('\n');
  const body =
    before === null
      ? [`*** Add File: ${file}`, ...lines(after).map((line) => `+${line}`)]
      : [`*** Update File: ${file}`, '@@', ` ${lines(before).at(-1) ?? ''}`, ...lines(after.slice(before.length)).map((line) => `+${line}`)];
  return ['*** Begin Patch', ...body, '*** End Patch'].join('\n');
}

/** The four ways that tell about an edit before it is made, each in a session of its own. */
const EDIT_SURFACES = ['claude', 'codex', 'mcp', 'cli'] as const;
type EditSurface = (typeof EDIT_SURFACES)[number];

/** A Claude Code `Write` of what `change` leaves. */
function writeCall(world: RuleWorld, change: Change, session: string) {
  return {
    session_id: session,
    cwd: world.repo.dir,
    permission_mode: 'default',
    hook_event_name: 'PreToolUse',
    tool_name: 'Write',
    tool_input: { file_path: path.join(world.repo.dir, change.file), content: change.after },
    tool_use_id: nextCall(),
  };
}

async function editVerdict(world: RuleWorld, change: Change, surface: EditSurface): Promise<Verdict> {
  const session = `session-${change.name}-${surface}`;
  if (surface === 'codex') {
    const fixture = fs.readFileSync(path.join(CODEX_FIXTURES, 'pre-tool-use-apply-patch.json'), 'utf8').replaceAll('/work/demo', world.repo.dir);
    const payload = { ...(JSON.parse(fixture) as object), session_id: session, tool_input: { command: patchOf(change) }, tool_use_id: nextCall() };
    const event = toCodexEvent('PreToolUse', payload);
    assert.ok(event !== undefined, `${change.name}: the patch is an event`);
    // The command has a time limit of its own, and lets the patch go ahead when a busy machine runs into it.
    for (let attempt = 0; attempt < 10 && world.kept(event) === undefined; attempt += 1) await world.codex('pre-tool-use', payload);
    const verdict = world.kept(event);
    assert.ok(verdict !== undefined, `${change.name}: the Codex patch was decided`);
    return verdict;
  }
  const payload = writeCall(world, change, session);
  const told = toTellEvent('PreToolUse', payload);
  assert.ok(told !== undefined);
  if (surface === 'claude') {
    await world.hook('pre-tool-use', payload);
    const verdict = world.kept(told);
    assert.ok(verdict !== undefined, `${change.name}: the hook call was decided`);
    return verdict;
  }
  const event: TellEvent = {
    ...told,
    id: eventId({ surface, sessionId: session, eventName: 'PreToolUse', toolUseId: payload.tool_use_id }),
    session: { ...told.session, surface },
  };
  return surface === 'mcp' ? mcpTell(await world.agent(), event) : cliTell(world, event);
}

async function editVerdicts(world: RuleWorld, change: Change): Promise<Readonly<Record<EditSurface, Verdict>>> {
  const found: [EditSurface, Verdict][] = [];
  for (const surface of EDIT_SURFACES) found.push([surface, await editVerdict(world, change, surface)]);
  return Object.fromEntries(found) as Record<EditSurface, Verdict>;
}

/** `ask check` of the working tree, with a budget that cuts nothing. */
async function asked(world: RuleWorld, args: Record<string, unknown> = {}): Promise<CheckResult> {
  const server = await world.agent();
  const call = await server.callTool('atlas_check', { worktree: world.repo.dir, budget_tokens: 100_000, ...args });
  assert.notEqual(call.result.isError, true, call.result.content[0]?.text);
  const { result } = (call.envelope as Envelope).data as { readonly result: CheckResult };
  return result;
}

interface Diffed {
  /** `ask check`, of the working tree. */
  readonly ask: CheckResult;
  /** What the commit hook runs, of what is staged. */
  readonly commit: CheckResult;
  /** The check of the committed change against the commit before it. */
  readonly base: CheckResult;
  /** `git commit`, through the hook `git-hook install` wrote. */
  readonly git: { readonly exit: number | null; readonly output: string };
}

let branches = 0;

/**
 * Make `files` the next change of a branch of its own and judge it where it is at each step: written, staged, committed.
 * A commit the hook stops is made with the hook skipped, so that the check against a base has it to judge.
 */
async function diffVerdicts(world: RuleWorld, files: Readonly<Record<string, string | null>>, then?: (start: string) => Promise<void>): Promise<Diffed> {
  const git = (...args: string[]) => world.repo.git(args);
  const start = (await git('rev-parse', 'HEAD')).trim();
  await git('switch', '--quiet', '-c', `case-${String((branches += 1))}`);
  for (const [name, text] of Object.entries(files)) {
    if (text === null) world.repo.remove(name);
    else world.repo.write(name, text);
  }
  const ask = await asked(world);
  await git('add', '--all', '--', ...Object.keys(files));
  const commit = await world.data<CheckResult>(['check', '--staged', '--commit-hook', '--json']);
  const made = await world.start('git', ['commit', '--quiet', '-m', 'a change']);
  if (made.exit !== 0) await git('commit', '--quiet', '--no-verify', '-m', 'a change');
  const base = await world.data<CheckResult>(['check', '--base', start, '--json']);
  await then?.(start);
  await git('switch', '--quiet', 'main');
  return { ask, commit, base, git: { exit: made.exit, output: made.stdout + made.stderr } };
}

/** The whole of what a check found: the verdict with its breaks and advice, and what it could and could not decide. */
const whole = ({ outcome, verdict, older, checked, unchecked, enforcing }: CheckResult) => ({
  outcome,
  verdict,
  older: older.count,
  checked,
  unchecked,
  enforcing,
});

/** Every break of a verdict, as what a person is told of it. */
const breaksOf = (verdict: Verdict) =>
  verdict.kind === 'proceed'
    ? []
    : [verdict, ...(verdict.more_breaks ?? [])].map(({ rule, approved_way, facts, path: file, key }) => ({
        rule: rule.id,
        approved_way,
        facts,
        file,
        key,
      }));

const uncheckedOf = ({ unchecked = [] }: { readonly unchecked?: CheckResult['unchecked'] }, rule: string): string[] =>
  unchecked.filter(({ rule_id }) => rule_id === rule).map(({ reason }) => reason);

describe('one change, one verdict on every surface', () => {
  const cleanups: (() => Promise<void>)[] = [];
  let world: RuleWorld;
  let log = '';
  /** How often the project's linter was loaded so far. */
  const loads = (): number => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').length - 1 : 0);

  before(async () => {
    world = await ruleWorld(
      { after: (run) => void cleanups.push(run) },
      {
        profile: {
          files: { '.gitignore': 'node_modules/\n', 'package.json': PACKAGE, 'eslint.config.js': CONFIG, 'src/old.js': OLD },
        },
        rules: {
          repository: { 'okf/atlas/rules/logger.md': LOGGER, 'okf/atlas/rules/no-eval.md': NO_EVAL, 'okf/atlas/rules/notes.md': NOTES },
          shared: { 'clock.md': CLOCK },
        },
      },
    );
    log = path.join(world.env['GSD_ATLAS_USER_DIR'] as string, 'linter-loads');
    world.repo.write('node_modules/eslint/package.json', '{ "name": "eslint", "version": "10.0.0", "main": "index.cjs" }\n');
    world.repo.write('node_modules/eslint/index.cjs', standIn(log));
    // A person allows one experimental function by name, and the project commits that.
    const allowed = await world.command(['rules', 'allow', 'atlas/experimental-api', 'node:widgets#tune'], ['Tuned by hand.', 'reviewer']);
    assert.equal(allowed.exit, 0, allowed.stderr);
    await world.repo.commitAll('allow tune');
    const installed = await world.cli(['git-hook', 'install']);
    assert.equal(installed.exit, 0, installed.stderr);
  });

  after(async () => {
    for (const run of cleanups) await run();
  });

  it('one added use gets one verdict on every surface', async () => {
    for (const [rule, key, change] of KINDS) {
      const edits = await editVerdicts(world, change);
      const expected = breaksOf(edits.claude);
      assert.deepEqual(expected.map((each) => [each.rule, each.file, each.key]), [[rule, change.file, key]], change.name);
      // What Node no longer describes has its way from the line below the range, or from Node's list of deprecations.
      if (change.name === 'removed' || change.name === 'constructor') assert.match(expected[0]?.approved_way.text ?? '', /spinNew/, change.name);
      for (const surface of EDIT_SURFACES) {
        assert.equal(edits[surface].kind, 'redirect', `${change.name}: ${surface}`);
        assert.deepEqual(breaksOf(edits[surface]), expected, `${change.name}: ${surface} and the Claude Code hook differ`);
      }

      const diffs = await diffVerdicts(world, { [change.file]: change.after });
      for (const surface of ['ask', 'commit', 'base'] as const) {
        assert.deepEqual(breaksOf(diffs[surface].verdict), expected, `${change.name}: ${surface} and the Claude Code hook differ`);
        assert.deepEqual(whole(diffs[surface]), whole(diffs.ask), `${change.name}: ${surface} and ask check differ`);
      }
      // The commit itself was stopped, with the same rule and approved way.
      assert.equal(diffs.git.exit, 1, diffs.git.output);
      assert.ok(diffs.git.output.includes(rule), diffs.git.output);
      assert.ok(diffs.git.output.includes(expected[0]?.approved_way.text ?? 'no approved way'), diffs.git.output);
    }
  });

  it('a break of every kind that a shell command writes is told, holds Stop and goes to a person when it comes back', async () => {
    // Without TypeScript in the repository only Node's own data says what is deprecated (plan 05-53).
    assert.ok(!fs.existsSync(path.join(world.repo.dir, 'node_modules', 'typescript')), 'the repository has no TypeScript');

    const payload = (fixture: string, session: string): Record<string, unknown> => {
      const text = fs.readFileSync(path.join(HOOK_FIXTURES, fixture), 'utf8').replaceAll('/work/demo', world.repo.dir);
      return { ...(JSON.parse(text) as Record<string, unknown>), session_id: session };
    };
    /** A shell command that leaves `change`: its two hook events around the write. Returns what the agent is told after it. */
    const commanded = async (change: Change, session: string): Promise<{ readonly text: string; readonly verdict: Verdict }> => {
      const { tool_response: response, ...call } = { ...payload('post-tool-use-bash.json', session), tool_use_id: nextCall() } as Record<string, unknown>;
      const starting = { ...call, hook_event_name: 'PreToolUse' };
      assert.equal(await world.hook('pre-tool-use', starting), '', 'a command is never refused');
      await world.looked(toTellEvent('PreToolUse', starting));
      world.repo.write(change.file, change.after);
      const body = { ...call, tool_response: response };
      const reply = await world.hook('post-tool-use', body);
      const event = toTellEvent('PostToolUse', body);
      assert.ok(event !== undefined);
      const verdict = world.kept(event);
      assert.ok(verdict !== undefined, `${change.name}: the command was looked at`);
      assert.notEqual(reply, '', `${change.name}: the agent is told`);
      return { text: String(claudeHookOutputSchema.parse(JSON.parse(reply)).hookSpecificOutput.additionalContext), verdict };
    };
    const atStop = async (session: string): Promise<{ readonly decision?: string; readonly reason?: string; readonly systemMessage?: string }> => {
      const reply = await world.hook('stop', payload('stop.json', session));
      return reply === '' ? {} : claudeStopOutputSchema.parse(JSON.parse(reply));
    };
    const said = (verdict: Verdict) => breaksOf(verdict).map(({ rule, approved_way, key, file }) => ({ rule, approved_way, key, file }));

    const kinds = KINDS.map(([rule, , change]) => ({
      rule,
      session: `session-${change.name}-stubborn`,
      refused: { ...change, file: `src/${change.name}-refused.js` },
      written: { ...change, file: `src/${change.name}-written.js` },
      expected: [] as ReturnType<typeof said>,
    }));
    try {
      // Every kind is written before any session stops, so that each has the breaks of the others beside its own.
      for (const kind of kinds) {
        const { rule, session, refused, written } = kind;
        const before = writeCall(world, refused, session);
        await world.hook('pre-tool-use', before);
        const event = toTellEvent('PreToolUse', before);
        assert.ok(event !== undefined);
        const edit = world.kept(event);
        assert.ok(edit !== undefined, `${written.name}: the edit was decided`);
        assert.equal(edit.kind, 'redirect', `${written.name}: the edit is refused`);
        assert.ok(uncheckedOf(edit, 'atlas/deprecated-api').includes('typescript_facts_missing'), written.name);
        // The same text, in another file: a first attempt for that file.
        kind.expected = said(edit).map((each) => ({ ...each, file: written.file }));

        const after = await commanded(written, session);
        assert.equal(after.verdict.kind, 'redirect', `${written.name}: after the command`);
        assert.deepEqual(said(after.verdict), kind.expected, `${written.name}: after the command and the edit hook differ`);
        for (const words of [rule, kind.expected[0]?.approved_way.text ?? 'no approved way', 'This change is already in the file.']) {
          assert.ok(after.text.includes(words), `${written.name}: ${after.text}`);
        }
      }

      for (const { rule, session, written, expected } of kinds) {
        const held = await atStop(session);
        assert.equal(held.decision, 'block', `${written.name}: Stop holds`);
        for (const words of [rule, written.file, expected[0]?.approved_way.text ?? 'no approved way']) {
          assert.ok(held.reason?.includes(words), `${written.name}: ${String(held.reason)}`);
        }

        // Mended, the session can stop, whatever the other sessions have left in the tree.
        world.repo.remove(written.file);
        assert.equal((await atStop(session)).decision, undefined, `${written.name}: Stop lets go`);

        const again = await commanded(written, session);
        assert.equal(again.verdict.kind, 'escalate', `${written.name}: written again`);
        assert.deepEqual(said(again.verdict), expected, `${written.name}: the hand-over and the edit hook differ`);
        assert.match(again.text, /Report to the person or the planner/, written.name);
        world.repo.remove(written.file);
      }
    } finally {
      // A file left in the tree would make the later cases fail for a reason that is not theirs.
      for (const { written } of kinds) world.repo.remove(written.file);
    }
  });

  it('ask check, a commit and a base check give the same whole verdict', async () => {
    const change = added('linted', EVALS);
    const before = loads();
    const edits = await editVerdicts(world, change);
    for (const surface of EDIT_SURFACES) {
      assert.equal(edits[surface].kind, 'proceed', surface);
      assert.deepEqual(uncheckedOf(edits[surface], 'repo/no-eval'), ['full_lane_only'], surface);
    }
    assert.equal(loads(), before, 'no edit surface starts the linter');

    const diffs = await diffVerdicts(world, { [change.file]: change.after });
    assert.ok(loads() > before, 'a check of a diff runs the linter');
    assert.deepEqual(
      breaksOf(diffs.ask.verdict).map((each) => [each.rule, each.file]),
      [['repo/no-eval', change.file]],
    );
    assert.deepEqual(diffs.ask.verdict.advice?.map((each) => each.rule.id), ['repo/notes']);
    assert.deepEqual(uncheckedOf(diffs.ask, 'repo/no-eval'), []);
    assert.deepEqual(whole(diffs.commit), whole(diffs.ask), 'the commit and ask check differ');
    assert.deepEqual(whole(diffs.base), whole(diffs.ask), 'the base check and ask check differ');
    assert.equal(diffs.git.exit, 1, diffs.git.output);
    assert.ok(diffs.git.output.includes('repo/no-eval'), diffs.git.output);
  });

  it('a changed ESLint config leaves the linter rules of ask check to commit and CI', async () => {
    const files = {
      'eslint.config.js': `${CONFIG}// changed beside the code\n`,
      'src/mixed.js': `import { frobnicate } from 'node:widgets';\nfrobnicate();\n${EVALS}`,
    };
    let again: CheckResult | undefined;
    const diffs = await diffVerdicts(world, files, async (start) => {
      // Committed, the config is that of the last commit, so an ask with the same base runs it.
      again = await asked(world, { base: start });
    });
    assert.ok(again !== undefined);

    assert.deepEqual(uncheckedOf(diffs.ask, 'repo/no-eval'), ['linter_config_not_committed']);
    assert.ok(!breaksOf(diffs.ask.verdict).some((each) => each.rule === 'repo/no-eval'));
    for (const surface of ['commit', 'base'] as const) {
      const full = diffs[surface];
      assert.deepEqual(uncheckedOf(full, 'repo/no-eval'), [], surface);
      const breaks = breaksOf(full.verdict);
      assert.deepEqual(breaks.map((each) => each.rule).sort(), ['atlas/experimental-api', 'repo/no-eval'], surface);
      // Without that one rule the three say the same: the other breaks, the advice and the other unchecked rules.
      assert.deepEqual(breaksOf(diffs.ask.verdict), breaks.filter((each) => each.rule !== 'repo/no-eval'), surface);
      assert.deepEqual(diffs.ask.verdict.advice, full.verdict.advice, surface);
      assert.deepEqual(diffs.ask.unchecked.filter(({ rule_id }) => rule_id !== 'repo/no-eval'), full.unchecked, surface);
      assert.equal(diffs.ask.checked, full.checked - 1, surface);
    }
    assert.deepEqual(whole(again), whole(diffs.base), 'ask check with the base and the base check differ');
  });

  it('a changed rule file is held to its approval at the commit and against a base, not by an ask of the working tree', async () => {
    let again: CheckResult | undefined;
    const changed = LOGGER.replace('Use the team module.', 'Use any module.');
    const diffs = await diffVerdicts(world, { 'okf/atlas/rules/logger.md': changed }, async (start) => {
      again = await asked(world, { base: start });
    });
    assert.ok(again !== undefined);
    const rules = (result: CheckResult): string[] => breaksOf(result.verdict).map((each) => each.rule);
    assert.deepEqual(rules(diffs.ask), []);
    assert.deepEqual(rules(diffs.commit), ['atlas/unreviewed-approval']);
    assert.deepEqual(whole(diffs.base), whole(diffs.commit));
    assert.deepEqual(whole(again), whole(diffs.base), 'ask check with the base and the base check differ');
  });

  it('no surface blocks a guarded use, an allowed use or an old break', async () => {
    const cases: readonly Change[] = [
      added('guarded', "import * as widgets from 'node:widgets';\nif (widgets.newer) widgets.newer();\n"),
      added('allowed', "import { tune } from 'node:widgets';\ntune();\n"),
      { name: 'old-break', file: 'src/old.js', before: OLD, after: `${OLD}export const more = 1;\n` },
    ];
    for (const change of cases) {
      const edits = await editVerdicts(world, change);
      for (const surface of EDIT_SURFACES) assert.equal(edits[surface].kind, 'proceed', `${change.name}: ${surface}`);
      const diffs = await diffVerdicts(world, { [change.file]: change.after });
      for (const surface of ['ask', 'commit', 'base'] as const) {
        assert.equal(diffs[surface].verdict.kind, 'proceed', `${change.name}: ${surface} ${JSON.stringify(diffs[surface].verdict)}`);
        assert.deepEqual(whole(diffs[surface]), whole(diffs.ask), `${change.name}: ${surface} and ask check differ`);
      }
      assert.equal(diffs.git.exit, 0, diffs.git.output);
    }
  });

  it('a global that browsers have too blocks on every surface in a file that loads a Node module, and on none in another', async () => {
    const BARE = 'new Sprocket();\n';
    const WHY = /browsers have this global too/;
    const advised = ({ advice = [] }: Verdict) => advice.map(({ rule, approved_way }) => ({ rule: rule.id, way: approved_way.text }));

    const server: Change = { name: 'node-global', file: 'src/server.ts', before: null, after: `import 'node:fs';\n${BARE}` };
    const edits = await editVerdicts(world, server);
    const expected = breaksOf(edits.claude);
    assert.deepEqual(
      expected.map((each) => [each.rule, each.file, each.key]),
      [['atlas/experimental-api', server.file, 'global#Sprocket']],
    );
    for (const surface of EDIT_SURFACES) {
      assert.equal(edits[surface].kind, 'redirect', surface);
      assert.deepEqual(breaksOf(edits[surface]), expected, `${surface} and the Claude Code hook differ`);
    }
    const blocked = await diffVerdicts(world, { [server.file]: server.after });
    for (const surface of ['ask', 'commit', 'base'] as const) {
      assert.deepEqual(breaksOf(blocked[surface].verdict), expected, `${surface} and the Claude Code hook differ`);
      assert.deepEqual(whole(blocked[surface]), whole(blocked.ask), `${surface} and ask check differ`);
    }
    assert.equal(blocked.git.exit, 1, blocked.git.output);

    // The same use in a file that may be meant for a browser is advice everywhere, in the same words.
    const page: Change = { name: 'page-global', file: 'src/page.ts', before: null, after: BARE };
    const told = await editVerdicts(world, page);
    const advice = advised(told.claude);
    assert.equal(advice.length, 1, JSON.stringify(advice));
    assert.match(advice[0]?.way ?? '', WHY);
    for (const surface of EDIT_SURFACES) {
      assert.equal(told[surface].kind, 'proceed', surface);
      assert.deepEqual(advised(told[surface]), advice, `${surface} and the Claude Code hook differ`);
    }
    const passed = await diffVerdicts(world, { [page.file]: page.after });
    for (const surface of ['ask', 'commit', 'base'] as const) {
      assert.equal(passed[surface].verdict.kind, 'proceed', `${surface} ${JSON.stringify(passed[surface].verdict)}`);
      assert.deepEqual(advised(passed[surface].verdict), advice, `${surface} and the Claude Code hook differ`);
      assert.deepEqual(whole(passed[surface]), whole(passed.ask), `${surface} and ask check differ`);
    }
    assert.equal(passed.git.exit, 0, passed.git.output);

    // A use that was there before the file loads a Node module is no new one (D-02).
    world.repo.write('src/held.ts', BARE);
    await world.repo.commitAll('hold a global');
    const gains: Change = { name: 'held-global', file: 'src/held.ts', before: BARE, after: `${BARE}import 'node:fs';\n` };
    const kept = await editVerdicts(world, gains);
    for (const surface of EDIT_SURFACES) assert.equal(kept[surface].kind, 'proceed', `${gains.name}: ${surface}`);
    const still = await diffVerdicts(world, { [gains.file]: gains.after });
    for (const surface of ['ask', 'commit', 'base'] as const) {
      assert.equal(still[surface].verdict.kind, 'proceed', `${gains.name}: ${surface} ${JSON.stringify(still[surface].verdict)}`);
      assert.deepEqual(whole(still[surface]), whole(still.ask), `${gains.name}: ${surface} and ask check differ`);
    }
    assert.equal(still.git.exit, 0, still.git.output);
  });

  it('a linter that is turned off, or has no config, is said alike by the three checks', async () => {
    const before = loads();
    await world.disable(['typescript-eslint']);
    const off = await diffVerdicts(world, { 'src/off.js': EVALS });
    for (const surface of ['ask', 'commit', 'base'] as const) {
      assert.deepEqual(uncheckedOf(off[surface], 'repo/no-eval'), ['linter_disabled'], surface);
      assert.deepEqual(whole(off[surface]), whole(off.ask), `${surface} and ask check differ`);
    }
    await world.disable([]);

    const git = (...args: string[]) => world.repo.git(args);
    await git('switch', '--quiet', '-c', 'without-config');
    await git('rm', '--quiet', 'eslint.config.js');
    await git('commit', '--quiet', '--no-verify', '-m', 'no ESLint config');
    const start = (await git('rev-parse', 'HEAD')).trim();
    world.repo.write('src/none.js', EVALS);
    const ask = await asked(world);
    await git('add', '--', 'src/none.js');
    const commit = await world.data<CheckResult>(['check', '--staged', '--commit-hook', '--json']);
    await git('commit', '--quiet', '--no-verify', '-m', 'a change');
    const base = await world.data<CheckResult>(['check', '--base', start, '--json']);
    await git('switch', '--quiet', 'main');
    for (const [surface, found] of Object.entries({ ask, commit, base })) {
      assert.deepEqual(uncheckedOf(found, 'repo/no-eval'), ['linter_config_error'], surface);
      assert.deepEqual(whole(found), whole(ask), `${surface} and ask check differ`);
    }
    assert.equal(loads(), before, 'the linter was never loaded');
  });

  it('missing facts leave the same rules unchecked on every surface', async (t) => {
    const bare = await ruleWorld(t, { facts: false });
    const change = added('unknown', "import { frobnicate, spinOld } from 'node:widgets';\nfrobnicate(spinOld);\n");
    const sorted = ({ unchecked = [] }: { readonly unchecked?: CheckResult['unchecked'] }) =>
      unchecked.map(({ rule_id, reason }) => `${rule_id} ${reason}`).sort();

    const edits = await editVerdicts(bare, change);
    const expected = sorted(edits.claude);
    assert.ok(expected.includes('atlas/experimental-api sdk_facts_missing'), expected.join(', '));
    for (const surface of EDIT_SURFACES) {
      assert.equal(edits[surface].kind, 'proceed', surface);
      assert.deepEqual(sorted(edits[surface]), expected, `${surface} and the Claude Code hook differ`);
    }
    const installed = await bare.cli(['git-hook', 'install']);
    assert.equal(installed.exit, 0, installed.stderr);
    const diffs = await diffVerdicts(bare, { [change.file]: change.after });
    for (const surface of ['ask', 'commit', 'base'] as const) {
      assert.equal(diffs[surface].verdict.kind, 'proceed', surface);
      assert.deepEqual(sorted(diffs[surface]), expected, `${surface} and the Claude Code hook differ`);
    }
    assert.equal(diffs.git.exit, 0, diffs.git.output);
  });
});

// ---------------------------------------------------------------------------------------------
// No mode: nothing a user, the environment or a command line sets makes one surface stricter or softer (team answer 7).

/** A name that would switch enforcement, as a whole `_` or `-` separated word, so `model` and `modules` are not it. */
const MODE_NAME = /(?:^|[_-])(?:mode|enforce[a-z]*|advise|advisory)(?:$|[_-])/i;

/** Where a verdict is made or carried: here no property called mode, enforcement or advise is read at all. */
const VERDICT_PATH = /^src\/(?:guide|hook-adapters|mcp-shim)\/|^src\/host\/(?:guide|profile|config)\.ts$/;

/** The reads of an enforcement mode in one source file. */
function modeReads(file: string, text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/\benv(?:\?\.|\.|\[\s*['"`])([A-Za-z_][A-Za-z0-9_]*)/g)) {
    if (MODE_NAME.test(match[1] ?? '')) found.push(`${file}: reads the environment variable ${match[1] ?? ''}`);
  }
  for (const match of text.matchAll(/\b(?:GSD_)?ATLAS_[A-Z0-9_]+/g)) {
    if (MODE_NAME.test(match[0])) found.push(`${file}: names the variable ${match[0]}`);
  }
  for (const match of text.matchAll(/\b(?:config|settings)(?:\??\.\w+)*(?:\??\.|\[\s*['"`])(?:mode|enforcement|advise)\b/gi)) {
    found.push(`${file}: reads the setting ${match[0]}`);
  }
  if (VERDICT_PATH.test(file)) {
    for (const match of text.matchAll(/(?:\.|\[\s*['"`])(?:mode|enforcement|advise)\b/g)) found.push(`${file}: reads ${match[0]}`);
  }
  return found;
}

/** Every property name a schema accepts, at any depth. */
function propertyNames(schema: z.ZodType): string[] {
  const names: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(walk);
    if (typeof node !== 'object' || node === null) return;
    const properties = (node as { properties?: Record<string, unknown> }).properties;
    if (properties !== undefined) names.push(...Object.keys(properties));
    Object.values(node).forEach(walk);
  };
  walk(z.toJSONSchema(schema, { io: 'input' }));
  return names;
}

describe('no modes', () => {
  it('no enforcement mode is read anywhere', () => {
    // The scan is shown to see each kind of read before its silence is believed.
    for (const [file, planted] of [
      ['src/host/x.ts', 'const a = process.env.GSD_ATLAS_MODE;'],
      ['src/host/x.ts', "const b = env['ATLAS_ENFORCEMENT'];"],
      ['src/cli/x.ts', 'const c = options.config.host?.enforcement;'],
      ['src/guide/x.ts', 'if (request.mode === "advise") return;'],
    ] as const) {
      assert.notDeepEqual(modeReads(file, planted), [], planted);
    }

    const sources = fs
      .readdirSync(path.join(ROOT, 'src'), { recursive: true })
      .map((name) => `src/${String(name).split(path.sep).join('/')}`)
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts') && !file.includes('/__fixtures__/'));
    assert.ok(sources.length > 100, `the source tree was read, got ${String(sources.length)} files`);
    assert.deepEqual(
      sources.flatMap((file) => modeReads(file, fs.readFileSync(path.join(ROOT, file), 'utf8'))),
      [],
    );

    // No user setting and no field of a question or an event carries one.
    for (const schema of [USER_CONFIG_SCHEMA, askRequestSchema, tellEventSchema]) {
      const names = propertyNames(schema);
      assert.ok(names.length > 0);
      assert.deepEqual(names.filter((name) => MODE_NAME.test(name)), []);
    }

    // No flag either. `--mode` is how `find` and `history` match names and how `bug` hides them; no Guide command takes it.
    assert.deepEqual(
      Object.keys(FLAGS).filter((flag) => flag !== 'mode' && MODE_NAME.test(flag)),
      [],
    );
    assert.deepEqual(
      COMMANDS.filter((command) => command.flags.includes('mode'))
        .map((command) => command.name)
        .sort(),
      ['bug', 'find', 'history'],
    );
  });
});
